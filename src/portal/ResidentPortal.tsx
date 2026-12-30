/**
 * @module web/ui/portal/ResidentPortal
 *
 * Mobile-first Resident Self-Service Portal & "Buzz Me In" PWA shell rendered when a signed-in user opens a gate
 * with `role === 'resident'`. Delegates state/polling to `usePortalData` and renders focused tab components.
 */
import { useEffect, useRef, useState } from 'react';
import {
  AppBar,
  IconButton,
  NavigationBar,
  NavigationBarItem,
  NavigationRail,
  NavigationRailItem,
} from 'material/react';
import type { GateInfo, ResidentRequest, TransactionRow } from '../types.ts';
import { Alert, Container, ICON_SVG, Inline, Stack } from '../ui/index.ts';
import { api, apiBlob, errorText, lsGet, lsSet, type SocialHashNotice } from '../api.ts';
import { detectWebSurface, logWebEvent, startWebTrace } from '../firebase.ts';
import { useBackLayer } from '../back.ts';
import { useConfirm } from '../Confirm.tsx';
import { usePhone } from '../phone.ts';
import { GateBrandHeader } from '../components/GateBrandHeader.tsx';
import { resolvePortalBranding } from '../lib/branding.ts';
import { triggerBlobDownload } from '../lib/download.ts';
import { endClientSession } from '../lib/session-teardown.ts';
import { HiddenStaffGatesBanner } from '../account/SocialSignIn.tsx';
import { UserSettings } from '../account/UserSettings.tsx';
import type { SignedIn } from '../App.tsx';
import { PortalActivityTab } from './PortalActivityTab.tsx';
import { PortalGateTab } from './PortalGateTab.tsx';
import { PortalRequestsTab } from './PortalRequestsTab.tsx';
import { portalRequestsDraftKey, portalUrl, usePortalData } from './usePortalData.ts';

interface ResidentPortalProps {
  session: SignedIn;
  gate: GateInfo;
  initialTab?: PortalTab;
  socialLinkNotice?: SocialHashNotice | null;
  onDismissSocialLinkNotice?: () => void;
  onChange: () => void;
  onSessionReload?: () => void;
  onBackToStaff?: () => void;
}

type PortalTab = 'gate' | 'activity' | 'requests' | 'account';
const MAX_TAB_HISTORY = 15;

function isPortalTab(value: string): value is PortalTab {
  return value === 'gate' || value === 'activity' || value === 'requests' || value === 'account';
}

function formatRerollNotice(reply: {
  syncedToGate: boolean | 'sending';
  nextScheduledSend: string | null;
}): string {
  if (reply.syncedToGate === 'sending') {
    return 'New gate code generated and sending to the gate now…';
  }
  if (reply.nextScheduledSend) {
    return `New gate code saved. It will update on the gate automatically around ${new Date(reply.nextScheduledSend).toLocaleString()} (or sooner if management sends it).`;
  }
  return 'New gate code saved. Management has been notified to send it to the gate.';
}

function formatVisibilityNotice(
  nextHidden: boolean,
  reply: { syncedToGate?: boolean | 'sending'; nextScheduledSend?: string | null },
): string {
  const statusLabel = nextHidden ? 'Hidden from directory' : 'Listed in directory';
  if (reply.syncedToGate === 'sending') {
    return `${statusLabel} — syncing to the gate now…`;
  }
  if (reply.syncedToGate === true) {
    return `${statusLabel} and synced to the gate.`;
  }
  if (reply.nextScheduledSend) {
    return `${statusLabel} — saved and scheduled to sync to the gate around ${new Date(reply.nextScheduledSend).toLocaleString()} (or sooner if management sends it).`;
  }
  return `${statusLabel} — saved and waiting for the next send to gate.`;
}

function installTipForBrowser(): string {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return '';
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (standalone) return '';
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad/i.test(ua))
    return 'Install on your iPhone: tap Share → Add to Home Screen in Safari, then open the new icon for 1-tap access and push notifications.';
  if (/Android/i.test(ua))
    return 'Install on Android: tap the browser menu (⋮) → Install app for 1-tap Home Screen access and push notifications.';
  return '';
}

export function ResidentPortal({
  session,
  gate,
  initialTab,
  socialLinkNotice = null,
  onDismissSocialLinkNotice,
  onChange,
  onSessionReload,
  onBackToStaff,
}: ResidentPortalProps) {
  const isPhone = usePhone();
  const [tab, setTab] = useState<PortalTab>(initialTab ?? 'gate');
  const [tabHistory, setTabHistory] = useState<PortalTab[]>([]);
  const tabRef = useRef<PortalTab>(tab);
  const tabHistoryRef = useRef<PortalTab[]>(tabHistory);
  tabRef.current = tab;
  const [selectedCode, setSelectedCode] = useState('');
  const [copied, setCopied] = useState('');
  const copiedTimer = useRef<number | undefined>(undefined);
  const [buzzingRelay, setBuzzingRelay] = useState<number | null>(null);
  const [rerolling, setRerolling] = useState(false);
  const [togglingVisibility, setTogglingVisibility] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [submittingRequest, setSubmittingRequest] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [installTip, setInstallTip] = useState(() =>
    lsGet('dk-hide-install-tip', false) ? '' : installTipForBrowser(),
  );
  const [dialog, confirm] = useConfirm();

  const goTab = (next: PortalTab) => {
    const prev = tabRef.current;
    if (prev === next) return;
    const history = tabHistoryRef.current;
    const nextHistory =
      history[history.length - 1] === prev ? history : [...history, prev].slice(-MAX_TAB_HISTORY);
    tabHistoryRef.current = nextHistory;
    tabRef.current = next;
    setTabHistory(nextHistory);
    setTab(next);
    window.scrollTo(0, 0);
  };

  const goBackTab = (): boolean => {
    const history = tabHistoryRef.current;
    const target = history[history.length - 1];
    if (!target) return false;
    const nextHistory = history.slice(0, -1);
    tabHistoryRef.current = nextHistory;
    tabRef.current = target;
    setTabHistory(nextHistory);
    setTab(target);
    window.scrollTo(0, 0);
    return nextHistory.length > 0;
  };

  useBackLayer(Boolean(onBackToStaff), () => onBackToStaff?.());
  useBackLayer(tabHistory.length > 0, goBackTab);

  useEffect(
    () => () => {
      window.clearTimeout(copiedTimer.current);
    },
    [],
  );

  const data = usePortalData({
    gatePhone: gate.phoneNumber,
    username: session.user,
    activeTab: tab,
    selectedCode,
    onSelectCode: setSelectedCode,
    onError: setError,
  });

  const buzzOpen = async (relay: number, relayName: string) => {
    if (!data.me || data.offline) return;
    if (
      !(await confirm({
        title: `Open ${relayName}?`,
        action: `Open ${relayName}`,
        color: 'blue',
        body: `This will momentarily open ${relayName} now and log a "Portal Open" entry for unit ${data.me.unit.directoryCode}.`,
      }))
    )
      return;
    setBuzzingRelay(relay);
    setNotice('');
    setError('');
    const surface = detectWebSurface();
    const trace = startWebTrace('gate_buzz_e2e');
    trace?.putAttribute('surface', surface);
    try {
      const reply = await api<{ ok: boolean; alreadyOpen: boolean; cooldownSeconds?: number }>(
        'POST',
        portalUrl(gate.phoneNumber, '/buzz'),
        {
          relay,
          code: data.me.unit.directoryCode,
        },
      );
      trace?.putAttribute('result', 'success');
      trace?.stop();
      logWebEvent('gate_buzz', { surface, result: 'success' });
      if (typeof reply.cooldownSeconds === 'number') data.applyCooldown(reply.cooldownSeconds);
      setNotice(reply.alreadyOpen ? `${relayName} is already open.` : `${relayName} opened.`);
      await Promise.all([
        typeof reply.cooldownSeconds === 'number' ? Promise.resolve() : data.loadStatus(),
        tab === 'activity' ? data.loadActivity() : Promise.resolve(),
      ]);
    } catch (err) {
      trace?.putAttribute('result', 'error');
      trace?.stop();
      logWebEvent('gate_buzz', { surface, result: 'error' });
      setError(errorText(err));
      await data.loadStatus();
    } finally {
      trace?.stop();
      setBuzzingRelay(null);
    }
  };

  const rerollCode = async (): Promise<boolean> => {
    if (!data.me || data.offline) return false;
    if (
      !(await confirm({
        title: 'Get a new 4-digit gate code?',
        action: 'Get a new gate code',
        color: 'blue',
        body:
          `Your current entry code will be replaced with a new random 4-digit code (${data.me.reroll.remainingToday} of ${data.me.reroll.maxPerDay} daily changes left).` +
          (data.me.reroll.nextScheduledSend
            ? ` Changes are scheduled to sync to the gate at ${new Date(data.me.reroll.nextScheduledSend).toLocaleString()}, or sooner if management sends manually.`
            : ' Management will be notified to send your new code to the gate.'),
      }))
    )
      return false;
    setRerolling(true);
    setNotice('');
    setError('');
    const trace = startWebTrace('portal_code_reroll');
    trace?.putAttribute('surface', detectWebSurface());
    try {
      const reply = await api<{
        entryCode: string;
        syncedToGate: boolean | 'sending';
        nextScheduledSend: string | null;
      }>('POST', portalUrl(gate.phoneNumber, '/reroll-code'), { code: data.me.unit.directoryCode });
      trace?.putAttribute('result', 'success');
      trace?.stop();
      setNotice(formatRerollNotice(reply));
      await Promise.all([data.loadMe(), data.loadStatus()]);
      return true;
    } catch (err) {
      trace?.putAttribute('result', 'error');
      trace?.stop();
      setError(errorText(err));
      return false;
    } finally {
      trace?.stop();
      setRerolling(false);
    }
  };

  const toggleVisibility = async (nextHidden: boolean) => {
    if (!data.me || data.offline) return;
    setTogglingVisibility(true);
    setNotice('');
    setError('');
    try {
      const reply = await api<{
        hidden: boolean;
        syncedToGate?: boolean | 'sending';
        nextScheduledSend?: string | null;
      }>('POST', portalUrl(gate.phoneNumber, '/visibility'), {
        hidden: nextHidden,
        code: data.me.unit.directoryCode,
      });
      setNotice(formatVisibilityNotice(nextHidden, reply));
      await Promise.all([data.loadMe(), data.loadStatus()]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setTogglingVisibility(false);
    }
  };

  const downloadPdf = async () => {
    if (!data.me) return;
    setDownloadingPdf(true);
    setError('');
    try {
      const { blob } = await apiBlob('POST', portalUrl(gate.phoneNumber, '/instructions.pdf'), {
        code: data.me.unit.directoryCode,
      });
      triggerBlobDownload(blob, `ResidentInstructions-${data.me.unit.directoryCode}.pdf`);
    } catch (err) {
      setError(`PDF download failed: ${errorText(err)}`);
    } finally {
      setDownloadingPdf(false);
    }
  };

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(''), 2000);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const submitReport = async (row: TransactionRow, note: string): Promise<boolean> => {
    if (!data.me || data.offline) return false;
    setReporting(true);
    try {
      await api('POST', portalUrl(gate.phoneNumber, '/activity/report'), {
        code: data.me.unit.directoryCode,
        txSource: row.source || 'gate',
        txKey: row.txKey,
        note: note.trim(),
      });
      setNotice('Reported as suspicious. Community administrators have been alerted.');
      await data.loadActivity();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setReporting(false);
    }
  };

  const loadedUnitCode = data.me?.unit.directoryCode ?? '';
  const unitMismatch = Boolean(selectedCode && loadedUnitCode && selectedCode !== loadedUnitCode);

  const submitRequest = async ({
    kind,
    phone,
    note,
  }: {
    kind: ResidentRequest['kind'];
    phone: string;
    note: string;
  }): Promise<boolean> => {
    if (!data.me || data.offline || unitMismatch) return false;
    setSubmittingRequest(true);
    setError('');
    try {
      await api('POST', portalUrl(gate.phoneNumber, '/requests'), {
        code: data.me.unit.directoryCode,
        kind,
        payload: kind === 'phone' ? { phone } : {},
        note,
      });
      setNotice('Request sent to management.');
      await data.loadRequests();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setSubmittingRequest(false);
    }
  };

  const switchGate = async () => {
    await api('DELETE', '/api/session/gate').catch(() => {});
    onChange();
  };

  const signOut = async () => {
    endClientSession();
    await api('DELETE', '/api/session').catch(() => {});
    onChange();
  };

  const brand = resolvePortalBranding(data.me, gate);
  const unitSubtitle = data.me
    ? `Unit #${data.me.unit.directoryCode}${data.me.unit.name ? ` · ${data.me.unit.name}` : ''}`
    : undefined;

  const navItems = (
    <>
      <NavigationRailItem
        value="gate"
        label="Gate"
        icon={ICON_SVG.doorFront}
        selectedIcon={ICON_SVG.doorFront}
      />
      <NavigationRailItem
        value="activity"
        label="Activity"
        icon={ICON_SVG.historyOutlined}
        selectedIcon={ICON_SVG.history}
      />
      <NavigationRailItem
        value="requests"
        label="Requests"
        icon={ICON_SVG.editNote}
        selectedIcon={ICON_SVG.editNote}
      />
      <NavigationRailItem
        value="account"
        label="Account"
        icon={ICON_SVG.personOutlined}
        selectedIcon={ICON_SVG.person}
      />
    </>
  );

  return (
    <div
      style={{
        display: isPhone ? 'block' : 'flex',
        minHeight: '100dvh',
        paddingBottom: isPhone ? 'calc(80px + env(safe-area-inset-bottom))' : 0,
        backgroundColor: 'var(--mtrl-sys-color-surface)',
      }}
    >
      {dialog}
      {!isPhone && (
        <aside
          style={{
            position: 'sticky',
            top: 0,
            height: '100dvh',
            flexShrink: 0,
            paddingLeft: 'env(safe-area-inset-left)',
            backgroundColor: 'var(--mtrl-sys-color-surface-container-low)',
            borderRight: '1px solid var(--mtrl-sys-color-outline-variant)',
          }}
        >
          <NavigationRail
            aria-label="Resident portal navigation"
            value={tab}
            noToggle
            onChange={(event) => {
              const next = event.detail.value;
              if (isPortalTab(next)) goTab(next);
            }}
          >
            {navItems}
          </NavigationRail>
        </aside>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 50,
            paddingTop: 'env(safe-area-inset-top)',
            backgroundColor: 'var(--mtrl-sys-color-surface)',
            borderBottom: '1px solid var(--mtrl-sys-color-outline-variant)',
          }}
        >
          <div
            style={{
              position: 'relative',
              minHeight: 64,
              marginLeft: isPhone ? 'env(safe-area-inset-left)' : 0,
              marginRight: 'env(safe-area-inset-right)',
            }}
          >
            <AppBar
              type="small"
              insetLayout="wide"
              noScroll
              aria-label="Resident portal header"
              subtitle={unitSubtitle}
              trailing={
                <Inline gap={4} style={{ flexShrink: 0 }}>
                  {onBackToStaff && (
                    <IconButton
                      aria-label="Staff console"
                      title="Staff console"
                      icon={ICON_SVG.swapHorizOutlined}
                      onClick={onBackToStaff}
                    />
                  )}
                  <IconButton
                    aria-label="Switch gate"
                    title="Switch gate"
                    icon={ICON_SVG.fenceOutlined}
                    onClick={switchGate}
                  />
                </Inline>
              }
            >
              <GateBrandHeader
                siteName={brand.siteName}
                logoUrl={brand.logoUrl}
                logoDarkUrl={brand.logoDarkUrl}
                bannerUrl={brand.bannerUrl}
                bannerDarkUrl={brand.bannerDarkUrl}
                logoMode={brand.logoMode}
                surface="compact"
                maxHeight={brand.logoMode === 'replace_name' ? 32 : 28}
                maxWidth={brand.logoMode === 'replace_name' ? 180 : 80}
                titleVariant="titleMedium"
                titleAs="span"
                titleStyle={{ fontWeight: 700 }}
                noWrap
              />
            </AppBar>
          </div>
        </div>

        <Container
          maxWidth="sm"
          style={{
            paddingTop: 16,
            paddingBottom: 24,
            paddingLeft: isPhone ? 'max(16px, env(safe-area-inset-left))' : 24,
            paddingRight: 'max(16px, env(safe-area-inset-right))',
          }}
        >
          <Stack gap={16}>
            {session.hasHiddenStaffGates && tab !== 'account' && (
              <HiddenStaffGatesBanner onSignOut={signOut} />
            )}
            {data.offline && (
              <Alert severity="warning">
                You&apos;re offline. Showing cached unit details (entry code hidden while offline).
              </Alert>
            )}
            {installTip && (
              <Alert
                severity="info"
                onClose={() => {
                  lsSet('dk-hide-install-tip', true);
                  setInstallTip('');
                }}
              >
                {installTip}
              </Alert>
            )}
            {notice && (
              <Alert severity="success" onClose={() => setNotice('')}>
                {notice}
              </Alert>
            )}
            {error && (
              <Alert severity="error" onClose={() => setError('')}>
                {error}
              </Alert>
            )}

            {tab === 'gate' && (
              <PortalGateTab
                me={data.me}
                loading={data.loadingMe}
                offline={data.offline}
                status={data.status}
                buzzingRelay={buzzingRelay}
                rerolling={rerolling}
                togglingVisibility={togglingVisibility}
                downloadingPdf={downloadingPdf}
                copied={copied}
                onSelectUnit={setSelectedCode}
                onBuzz={buzzOpen}
                onReroll={rerollCode}
                onToggleVisibility={toggleVisibility}
                onDownloadPdf={downloadPdf}
                onCopy={copyText}
              />
            )}

            {tab === 'activity' && (
              <PortalActivityTab
                gatePhone={gate.phoneNumber}
                unitCode={data.me?.unit.directoryCode || ''}
                activity={data.activity}
                loading={data.loadingActivity}
                offline={data.offline}
                reporting={reporting}
                onRefresh={data.loadActivity}
                onSubmitReport={submitReport}
              />
            )}

            <div hidden={tab !== 'requests'}>
              <PortalRequestsTab
                key={portalRequestsDraftKey(gate.phoneNumber, loadedUnitCode)}
                me={data.me}
                loadingMe={data.loadingMe}
                requests={data.requests}
                loadingRequests={data.loadingRequests}
                offline={data.offline}
                submitting={submittingRequest}
                unitMismatch={unitMismatch}
                onRefresh={data.loadRequests}
                onSubmit={submitRequest}
              />
            </div>

            {tab === 'account' && (
              <UserSettings
                session={session}
                onSaved={onSessionReload || onChange}
                resident
                onSignOut={signOut}
                socialLinkNotice={socialLinkNotice}
                onDismissSocialLinkNotice={onDismissSocialLinkNotice}
              />
            )}
          </Stack>
        </Container>
      </div>

      {isPhone && (
        <div
          style={{
            position: 'fixed',
            bottom: 0,
            left: 0,
            right: 0,
            zIndex: 1100,
            paddingLeft: 'env(safe-area-inset-left)',
            paddingRight: 'env(safe-area-inset-right)',
            backgroundColor: 'var(--mtrl-sys-color-surface-container)',
            borderTop: '1px solid var(--mtrl-sys-color-outline-variant)',
          }}
        >
          <NavigationBar
            aria-label="Resident portal navigation"
            value={tab}
            onChange={(event) => {
              const next = event.detail.value;
              if (isPortalTab(next)) goTab(next);
            }}
          >
            <NavigationBarItem
              value="gate"
              label="Gate"
              icon={ICON_SVG.doorFront}
              selectedIcon={ICON_SVG.doorFront}
            />
            <NavigationBarItem
              value="activity"
              label="Activity"
              icon={ICON_SVG.historyOutlined}
              selectedIcon={ICON_SVG.history}
            />
            <NavigationBarItem
              value="requests"
              label="Requests"
              icon={ICON_SVG.editNote}
              selectedIcon={ICON_SVG.editNote}
            />
            <NavigationBarItem
              value="account"
              label="Account"
              icon={ICON_SVG.personOutlined}
              selectedIcon={ICON_SVG.person}
            />
          </NavigationBar>
        </div>
      )}
    </div>
  );
}
