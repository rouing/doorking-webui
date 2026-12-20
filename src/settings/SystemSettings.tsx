import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Button,
  Card,
  CardContent,
  Chip,
  Link,
  Stack,
  Switch,
  Typography,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import type { BoardInfo, CameraSettings, GateConfig as Config, GateDomainReply, GateInfo, GatePrefs, GateSsoListReply, GateSsoProvider, ResidentsReply, SystemFamily, TransportsInfo } from '../types.ts';
import { errorText, gateUrl, useIsAdmin, useReadOnly, type GateApi } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { HelpTip } from '../HelpTip.tsx';
import { usePhone } from '../phone.ts';
import { isSeries1812, liveRelaysSupported, serverInitiated } from '../lib/shared.ts';
import { BrandingCard } from './BrandingCard.tsx';
import { BridgeDevicesCard } from './BridgeDevicesCard.tsx';
import { CameraForm } from './CameraForm.tsx';
import { GateConfig } from './GateConfig.tsx';
import { GateAlertsCard } from './GateAlertsCard.tsx';
import { GateCustomDomainCard } from './GateCustomDomainCard.tsx';
import { GateEmailCard } from './GateEmailCard.tsx';
import { GateSsoCard } from './GateSsoCard.tsx';
import { DeviceAssociation } from './LocalPrefs.tsx';
import { firmwareBanners1812 } from './settingValue1812.ts';
import { useGateSettings } from './useGateSettings.ts';
import { AddGateUserCard, ApiKeysCard, GateLoginCard, GateUsersCard } from './GateAccess.tsx';
import { PortalReviewsSection, ResidentPortalSettingsCard } from './PortalAdminCards.tsx';
import { WebhooksCard } from './Webhooks.tsx';

interface DeleteGateDataProps {
  phone: string;
  gapi: GateApi;
  onDeleted: () => void;
}

/**
 * Deletes everything this app stores about the gate (database rows for every user and the gate's folder), after a
 * warning. Nothing on the gate changes. Afterwards the gate is gone from every list, so the page returns to the list.
 *
 * @param props - Component props.
 * @param props.phone - Gate system phone number (digits or formatted).
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.onDeleted - On deleted.
 * @returns Rendered React element.
 */
function DeleteGateData({ phone, gapi, onDeleted }: DeleteGateDataProps) {
  const [dialog, confirm] = useConfirm();
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const remove = async () => {
    if (!await confirm({ title: `Delete everything stored about gate ${phone}?`, action: 'Delete all gate data', color: 'red',
      body: 'This permanently deletes, for every account on this computer: the gate and everyone\'s access to it (with its DKS login and master code), '
        + 'gate configuration, relay names, Device association, notes, the transaction history, History, scheduled transfers, '
        + 'camera settings, the pulled files, the working copy with any unsent changes, and every camera picture and video. '
        + 'It can\'t be undone (only from a backup). Nothing on the gate itself changes.' })) return;
    setError('');
    setInfo('Deleting…');
    try {
      const reply = await gapi<{ filesError?: string }>('POST', '/delete-data', { confirm: true });
      if (reply.filesError) {
        setInfo('');
        setError(`Database data deleted, but some files could not be deleted: ${reply.filesError}`);
        return;
      }
      onDeleted();
    } catch (err) {
      setInfo('');
      setError(`Not deleted: ${errorText(err)}`);
    }
  };
  return (
    <Card>
      {dialog}
      <CardContent>
        <Stack spacing={2}>
          <Typography variant="h6" component="h2" color="error" sx={{ display: 'flex', alignItems: 'center' }}>
            Delete all gate data<HelpTip of="deleteGateData" />
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Removes everything this app has stored about this gate, for <strong>every account</strong> on this computer, and takes it off
            every gate list. Use it when the gate is no longer managed here. Nothing on the gate changes; to manage it again, add it and pull.
          </Typography>
          <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Button variant="contained" color="error" onClick={remove}>Delete all gate data</Button>
            {info && <Typography variant="body2" color="text.secondary">{info}</Typography>}
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </CardContent>
    </Card>
  );
}

// Read-only hardware family and board/firmware summary shown on 1812 gates.
function SystemFamilyCard({ systemFamily, boardInfo }: { systemFamily: SystemFamily; boardInfo?: BoardInfo | null }) {
  const notices = firmwareBanners1812(boardInfo);
  const boardSummary = boardInfo
    ? `Board ${boardInfo.boardId}${boardInfo.compatSuffix ? ` (${boardInfo.compatSuffix})` : ''} · Firmware rev ${boardInfo.fwRev}`
    : 'Board and firmware revision appear after the first direct pull.';
  return (
    <Card>
      <CardContent>
        <Stack spacing={1.5}>
          <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography variant="h6" component="h2">System hardware</Typography>
            <Chip size="small" color="info" variant="outlined" label={systemFamily === 'series1812' ? '1812' : 'Series 30'} />
          </Stack>
          <Typography variant="body2" color="text.secondary">
            {systemFamily === 'series1812' ? 'DoorKing Series 1812 (read-only after creation).' : 'DoorKing Series 30 (read-only after creation).'}
          </Typography>
          <Typography variant="body2">{boardSummary}</Typography>
          {notices.map((notice) => (
            <Alert key={notice.message} severity={notice.severity}>{notice.message}</Alert>
          ))}
        </Stack>
      </CardContent>
    </Card>
  );
}

interface WorkingCopyFilesProps {
  phone: string;
  available: boolean;
  systemFamily?: SystemFamily;
}

/**
 * Downloads of the working copy's board files (names.map flags the 128-byte blocks of names.bin that changed;
 * data1812.map flags the 64-byte blocks of data1812.bin on Series 1812).
 *
 * @param props - Component props.
 * @param props.phone - Gate system phone number (digits or formatted).
 * @param props.available - Available.
 * @param [props.systemFamily] - Hardware family.
 * @returns Rendered React element.
 */
function WorkingCopyFiles({ phone, available, systemFamily }: WorkingCopyFilesProps) {
  const files = isSeries1812(systemFamily)
    ? ['data1812.bin', 'data1812.map']
    : ['names.bin', 'names.map', 'phone.bin', 'cards.bin'];
  return (
    <Card>
      <CardContent>
        <Stack spacing={2}>
          <Typography variant="h6" component="h2">Working copy files</Typography>
          <Typography variant="body2" color="text.secondary">
            {available ? 'Download the working copy\'s files, with every change saved to it.' : 'No working copy yet. Pull residents from the gate.'}
          </Typography>
          {available && (
            <Stack direction="row" spacing={2} useFlexGap sx={{ flexWrap: 'wrap' }}>
              {files.map((file) => (
                <Link key={file} variant="body2" underline="hover" href={gateUrl(phone, `/files/${file}`)} download={file}>{file}</Link>
              ))}
            </Stack>
          )}
        </Stack>
      </CardContent>
    </Card>
  );
}

interface StrongAdminPolicyCardProps {
  prefs: GatePrefs;
  gapi: GateApi;
  onSaved: () => Promise<void>;
}

function StrongAdminPolicyCard({ prefs, gapi, onSaved }: StrongAdminPolicyCardProps) {
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const enabled = Boolean(prefs.requireStrongAdmin);
  const toggle = async (next: boolean) => {
    setBusy(true);
    setInfo('');
    setError('');
    try {
      await gapi('PUT', '/prefs', { requireStrongAdmin: next });
      await onSaved();
      setInfo(next ? 'Strong confirmation is now required for all admin actions on this gate.' : 'Standard step-up rules restored.');
    } catch (err) {
      setError(`Not saved: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardContent>
        <Stack spacing={1.5}>
          <Typography variant="h6" component="h2">Admin security</Typography>
          <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Stack spacing={0.5} sx={{ flex: '1 1 20rem' }}>
              <Typography variant="body2" sx={{ fontWeight: 500 }}>Require strong sign-in for all admin actions</Typography>
              <Typography variant="body2" color="text.secondary">
                When enabled, every admin change on this gate requires a recent passkey confirmation or MFA single sign-in
                (within the server&apos;s step-up window). API keys are unaffected.
              </Typography>
            </Stack>
            <Switch
              checked={enabled}
              disabled={busy}
              onChange={(_, checked) => toggle(checked)}
              slotProps={{ input: { 'aria-label': 'Require strong sign-in for all admin actions' } }}
            />
          </Stack>
          {info && <Typography variant="body2" color="text.secondary">{info}</Typography>}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </CardContent>
    </Card>
  );
}

function SettingsSection({
  title, help, defaultExpanded = false, children,
}: { title: string; help?: string; defaultExpanded?: boolean; children: ReactNode }) {
  return (
    <Accordion variant="outlined" defaultExpanded={defaultExpanded} disableGutters slotProps={{ transition: { unmountOnExit: true } }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 600, display: 'flex', alignItems: 'center' }}>
          {title}{help && <HelpTip of={help} />}
        </Typography>
      </AccordionSummary>
      <AccordionDetails sx={{ pt: 0 }}>
        <Stack spacing={2}>{children}</Stack>
      </AccordionDetails>
    </Accordion>
  );
}

interface SystemSettingsProps {
  gate: GateInfo;
  phone: string;
  gapi: GateApi;
  prefs: GatePrefs;
  defaults: Config;
  list: ResidentsReply | null;
  cameras: CameraSettings | null;
  user: string;
  emailEnabled: boolean;
  socialConfigured?: boolean;
  hubOrigin?: string | null;
  verifiedGateCount?: number;
  onReload: () => Promise<void>;
  onSessionChange: () => void;
  onJobStarted: () => void;
  jobRunning?: boolean;
  onConnTypeCheckStarted?: () => void;
  transports?: TransportsInfo;
}

/**
 * System Settings: gate connection and users (admins), gate configuration, working copy
 * files, device association, cameras and deleting the gate's stored data. Relay names are on the
 * Relays page; Gate Settings are on the Gate Settings page; dark mode is in User Settings. Read-only users see the gate's configuration, disabled.
 *
 * @param props - Component props.
 * @param props.phone - Gate system phone number (digits or formatted).
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.prefs - Gate-scoped preferences object.
 * @param props.defaults - Defaults.
 * @param props.list - List of input items.
 * @param props.cameras - Camera runner instance.
 * @param props.user - Local account username (or actor name for audit logs).
 * @param props.emailEnabled - Email enabled.
 * @param props.onReload - Callback to reload the gate data.
 * @param props.onSessionChange - On session change.
 * @param props.onJobStarted - On job started.
 * @param [props.onConnTypeCheckStarted] - On a connection type check started (refreshes the gate's capabilities when it ends).
 * @param [props.transports] - The direct links the server allows (from the session; for the Gate connection form).
 * @returns Rendered React element.
 */
export function SystemSettings({ gate, phone, gapi, prefs, defaults, list, cameras, user, emailEnabled, socialConfigured, hubOrigin, verifiedGateCount, onReload, onSessionChange, onJobStarted,
  jobRunning, onConnTypeCheckStarted, transports }: SystemSettingsProps) {
  const settings = useGateSettings(gapi);
  const readOnly = useReadOnly();
  const isAdmin = useIsAdmin();
  const isPhone = usePhone();
  const [usersRefresh, setUsersRefresh] = useState(0);
  const [ssoProviders, setSsoProviders] = useState<GateSsoProvider[]>([]);
  const [ssoCallbackBaseUrl, setSsoCallbackBaseUrl] = useState('');
  const [ssoLoading, setSsoLoading] = useState(false);
  const [ssoError, setSsoError] = useState('');
  const ssoReqId = useRef(0);
  const [domainReply, setDomainReply] = useState<GateDomainReply | null>(null);
  const [domainLoading, setDomainLoading] = useState(false);
  const [domainError, setDomainError] = useState('');
  const domainReqId = useRef(0);

  const loadSso = useCallback(async () => {
    if (!isAdmin) return;
    const id = ++ssoReqId.current;
    setSsoLoading(true);
    try {
      const reply = await gapi<GateSsoListReply>('GET', '/sso');
      if (ssoReqId.current !== id) return;
      setSsoProviders(reply.providers ?? []);
      setSsoCallbackBaseUrl(reply.callbackBaseUrl ?? '');
      setSsoError('');
    } catch (err) {
      if (ssoReqId.current === id) setSsoError(errorText(err));
    } finally {
      if (ssoReqId.current === id) setSsoLoading(false);
    }
  }, [gapi, isAdmin]);

  const loadDomain = useCallback(async () => {
    if (!isAdmin) return;
    const id = ++domainReqId.current;
    setDomainLoading(true);
    try {
      const reply = await gapi<GateDomainReply>('GET', '/domain');
      if (domainReqId.current !== id) return;
      setDomainReply(reply);
      setDomainError('');
    } catch (err) {
      if (domainReqId.current === id) setDomainError(errorText(err));
    } finally {
      if (domainReqId.current === id) setDomainLoading(false);
    }
  }, [gapi, isAdmin]);

  useEffect(() => {
    ssoReqId.current++;
    setSsoProviders([]);
    setSsoCallbackBaseUrl('');
    setSsoError('');
    if (isAdmin) void loadSso();
    return () => { ssoReqId.current++; };
  }, [gapi, isAdmin, loadSso]);

  useEffect(() => {
    domainReqId.current++;
    setDomainReply(null);
    setDomainError('');
    if (isAdmin) void loadDomain();
    return () => { domainReqId.current++; };
  }, [gapi, isAdmin, loadDomain]);

  const is1812 = isSeries1812(gate);
  const boardInfo = settings.reply?.boardInfo ?? gate.boardInfo ?? null;
  const reloadAll = async () => { await onReload(); await settings.load(); };
  const shared = (
    <GateConfig prefs={prefs} defaults={defaults} list={list} gapi={gapi}
      systemFamily={gate.systemFamily}
      gate={{ memory: settings.field('systemMemory')?.gate, chips: settings.field('memoryChips')?.gate, systemFamily: gate.systemFamily }}
      onSaved={async () => { onSessionChange(); await reloadAll(); }} />
  );
  if (readOnly) {
    return (
      <Stack spacing={3}>
        <Typography variant="h5" component="h1">System Settings</Typography>
        {is1812 && <SystemFamilyCard systemFamily={gate.systemFamily} boardInfo={boardInfo} />}
        <fieldset disabled className="readonly-page">
          <Stack spacing={3}>
            {shared}
            {!isPhone && !is1812 && <DeviceAssociation prefs={prefs} gapi={gapi} onSaved={onReload} />}
          </Stack>
        </fieldset>
      </Stack>
    );
  }
  if (!isAdmin) {
    return (
      <Stack spacing={3}>
        <Typography variant="h5" component="h1">System Settings</Typography>
        {is1812 && <SystemFamilyCard systemFamily={gate.systemFamily} boardInfo={boardInfo} />}
        {shared}
        {!isPhone && !is1812 && <DeviceAssociation prefs={prefs} gapi={gapi} onSaved={onReload} />}
      </Stack>
    );
  }
  return (
    <Stack spacing={2}>
      <Typography variant="h5" component="h1" sx={{ mb: 1.5 }}>System Settings</Typography>
      {is1812 && <SystemFamilyCard systemFamily={gate.systemFamily} boardInfo={boardInfo} />}
      <SettingsSection title="Gate connection" help="gateConnection" defaultExpanded>
        <GateLoginCard
          phone={phone}
          gapi={gapi}
          transports={transports}
          onJobStarted={onJobStarted}
          onConnTypeCheckStarted={onConnTypeCheckStarted}
          onChange={onSessionChange}
        />
      </SettingsSection>
      {transports?.bridgeEnabled && (
        <SettingsSection title="Bridge devices" help="bridgeAdmin">
          <BridgeDevicesCard
            phone={phone}
            gapi={gapi}
            bridgeUrl={transports.bridgeUrl}
            jobRunning={jobRunning}
            onChanged={onSessionChange}
          />
        </SettingsSection>
      )}
      <GateUsersCard
        gapi={gapi}
        me={user}
        emailEnabled={emailEnabled}
        ssoProviders={ssoProviders}
        refreshKey={usersRefresh}
        onReload={onReload}
        onSessionChange={onSessionChange}
      />
      <SettingsSection title="Create or share a gate account">
        <AddGateUserCard gapi={gapi} emailEnabled={emailEnabled} onChanged={() => setUsersRefresh((n) => n + 1)} />
      </SettingsSection>
      <SettingsSection title="Security & Resident Portal">
        <StrongAdminPolicyCard prefs={prefs} gapi={gapi} onSaved={onReload} />
        <ResidentPortalSettingsCard
          prefs={prefs}
          gapi={gapi}
          socialConfigured={socialConfigured}
          liveRelays={liveRelaysSupported(gate)}
          serverInitiated={serverInitiated(gate)}
          connType={gate.connType}
          systemFamily={gate.systemFamily}
          capabilities={gate.capabilities}
          openableRelays={gate.openableRelays}
          onSaved={async () => { await onReload(); onSessionChange(); }}
        />
        <PortalReviewsSection gapi={gapi} onReload={onReload} />
      </SettingsSection>
      <SettingsSection title="Single Sign-On">
        <GateSsoCard
          gapi={gapi}
          providers={ssoProviders}
          callbackBaseUrl={ssoCallbackBaseUrl}
          loading={ssoLoading}
          loadError={ssoError}
          onReloadSso={loadSso}
          onUsersChanged={() => setUsersRefresh((n) => n + 1)}
        />
      </SettingsSection>
      <SettingsSection title="Branding">
        <BrandingCard
          gate={gate}
          gapi={gapi}
          customDomain={domainReply ? (domainReply.domain?.status === 'verified' ? domainReply.domain.domain : null) : (gate.customDomain ?? null)}
          hubOrigin={domainReply?.hubOrigin ?? hubOrigin ?? null}
          verifiedGateCount={domainReply?.verifiedGateCount ?? verifiedGateCount}
          onSaved={async () => { onSessionChange(); await onReload(); }}
        />
      </SettingsSection>
      <SettingsSection title="Custom Domain">
        <GateCustomDomainCard
          gapi={gapi}
          domainReply={domainReply}
          loading={domainLoading}
          loadError={domainError}
          onReloadDomain={loadDomain}
          onDomainUpdated={(next) => { setDomainReply(next); setDomainError(''); }}
          onReloadSso={loadSso}
        />
      </SettingsSection>
      <SettingsSection title="Email & Gate Alerts">
        <GateEmailCard
          gapi={gapi}
          gate={gate}
          siteName={gate.siteName}
          onChanged={async () => { await onReload(); onSessionChange(); }}
        />
        <GateAlertsCard prefs={prefs} gapi={gapi} emailEnabled={emailEnabled} onSaved={onReload} />
      </SettingsSection>
      <SettingsSection title="Integrations (API keys & Webhooks)">
        <ApiKeysCard phone={phone} gapi={gapi} />
        <WebhooksCard gapi={gapi} />
      </SettingsSection>
      <SettingsSection title="Gate configuration">
        {shared}
        <WorkingCopyFiles phone={phone} available={Boolean(settings.reply)} systemFamily={gate.systemFamily} />
        {!isPhone && !is1812 && <DeviceAssociation prefs={prefs} gapi={gapi} onSaved={onReload} />}
      </SettingsSection>
      <SettingsSection title="Cameras">
        <CameraForm settings={cameras} prefs={prefs} phone={phone} gapi={gapi} systemFamily={gate.systemFamily} openableRelays={gate.openableRelays} onSaved={onReload} />
      </SettingsSection>
      <SettingsSection title="Danger zone">
        <DeleteGateData phone={phone} gapi={gapi} onDeleted={onSessionChange} />
      </SettingsSection>
    </Stack>
  );
}
