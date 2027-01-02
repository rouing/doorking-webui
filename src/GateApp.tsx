import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  BottomSheet,
  Button,
  IconButton,
  NavigationRail,
  NavigationRailItem,
  Tab,
  Tabs,
} from 'material/react';
import type { GateCapabilities, GateInfo, ResidentRow } from './types.ts';
import {
  api,
  DraftActionsContext,
  errorText,
  gateApi,
  GateCapabilitiesContext,
  GateRoleContext,
  ReadOnlyContext,
  TRANSFER_TIMEOUT_MS,
  WorkingCopySavedContext,
  type DraftActions,
  type SocialHashNotice,
} from './api.ts';
import { canLocalSerialSend } from './lib/send-state.ts';
import { endClientSession } from './lib/session-teardown.ts';
import {
  applyGateEventDecision,
  GateEventGenContext,
  GateResourcesContext,
  PrefsReloadContext,
  useGateData,
  useGateJob,
} from './gate-data.ts';
import { useBackLayer } from './back.ts';
import { usePhone } from './phone.ts';
import { UserSettings } from './account/UserSettings.tsx';
import { featuresOf } from './format.ts';
import {
  DEFAULT_DEVICE_ASSOCIATION,
  fullImageSync,
  liveRelaysSupported,
  LOCAL_SERIAL_UNSUPPORTED_NOTE,
  serverInitiated,
} from './lib/shared.ts';
import { isWebSerialSupported } from './serial/web-serial-stream.ts';
import { WebSerialModal, type WebSerialMode } from './serial/WebSerialModal.tsx';
import { LiveView } from './camera/LiveView.tsx';
import { SnapViewer, type CardSnapshotTarget, type SnapshotTarget } from './camera/SnapViews.tsx';
import { useSnapshots } from './camera/snapshots.ts';
import { useConfirm } from './Confirm.tsx';
import { Alert, DisabledFieldset, ICON_SVG, Inline, Stack } from './ui/index.ts';
import { gateLabel } from './Gates.tsx';
import { JobDock, type DockState } from './JobDock.tsx';
import { Directory } from './panes/Directory.tsx';
import { useGateActions, workingCopyState } from './panes/WorkingCopyBar.tsx';
import {
  backKeepsPageMounted,
  BOARD_SETTING_TABS,
  isBoardSettingPage,
  NAV,
  PAGE_TITLES,
  pageShown,
  PINNED_NAV,
  type NavKey,
} from './nav/pages.ts';
import { GateSwitcher } from './nav/GateSwitcher.tsx';
import { GateSheet, PhoneTabBar, PhoneTopBar, TAB_PAGES } from './nav/PhoneNav.tsx';
import { PhoneMorePage } from './nav/PhoneMorePage.tsx';
import { QuickJump } from './nav/QuickJump.tsx';
import { SidebarItems } from './nav/SidebarItems.tsx';
import { Audit } from './panes/Audit.tsx';
import { History } from './panes/History.tsx';
import { Schedules } from './panes/Schedules.tsx';
import { ApbPage } from './settings/ApbPage.tsx';
import { GateSettingsPage } from './settings/GateSettingsEditor.tsx';
import { FacilityPage, HolidaysPage } from './settings/ListPages.tsx';
import { DeviceAssociation } from './settings/ServerPrefs.tsx';
import {
  ElevatorPage,
  HoldOpenPage,
  RelayElevatorPage,
  SecurityPage,
} from './settings/SchedulePages.tsx';
import {
  DisplayPage,
  LiveRelaysSheet,
  RelaySettingsPage,
  RelaysPage,
} from './settings/RelaysDisplay.tsx';
import { SystemSettings } from './settings/SystemSettings.tsx';
import { Transactions } from './panes/Transactions.tsx';
import type { SignedIn } from './App.tsx';

const EDIT_PAGES: NavKey[] = [
  'relaySettings',
  'holdOpen',
  'holidays',
  'security',
  'facility',
  'elevator',
  'relayElevator',
  'apb',
  'deviceAssociation',
  'gateSettings',
  'schedules',
];
const ADMIN_ONLY_PAGES: NavKey[] = ['schedules'];
const MAX_NAV_HISTORY = 25;
const TABLET_QUERY =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(min-width: 761px) and (max-width: 1024px)')
    : null;
const DEFAULT_RAIL_ICON = { icon: ICON_SVG.tuneOutlined, selected: ICON_SVG.tuneOutlined };
const RAIL_ICONS: Partial<Record<NavKey, { icon: string; selected: string }>> = {
  residents: { icon: ICON_SVG.peopleOutlined, selected: ICON_SVG.people },
  vendors: { icon: ICON_SVG.workOutlined, selected: ICON_SVG.work },
  transactions: { icon: ICON_SVG.listAltOutlined, selected: ICON_SVG.listAlt },
  audit: { icon: ICON_SVG.analyticsOutlined, selected: ICON_SVG.analyticsOutlined },
  relays: { icon: ICON_SVG.lockOpenOutlined, selected: ICON_SVG.lockOpen },
  history: { icon: ICON_SVG.historyOutlined, selected: ICON_SVG.history },
  schedules: { icon: ICON_SVG.scheduleOutlined, selected: ICON_SVG.schedule },
  prefs: { icon: ICON_SVG.settingsOutlined, selected: ICON_SVG.settingsOutlined },
  user: { icon: ICON_SVG.personOutlined, selected: ICON_SVG.person },
};

/**
 * Tablet NavigationRail destinations built directly from the capability-filtered nav model,
 * plus the Account item.
 */
export function tabletRailItems(
  elevators: boolean,
  capabilities?: GateCapabilities | null,
): { key: NavKey; label: string; icon: string; selectedIcon: string }[] {
  const out: { key: NavKey; label: string; icon: string; selectedIcon: string }[] = [];
  for (const item of [...NAV, ...PINNED_NAV]) {
    if ('key' in item && pageShown(item.key, elevators, capabilities)) {
      const pair = RAIL_ICONS[item.key] ?? DEFAULT_RAIL_ICON;
      out.push({ key: item.key, label: item.label, icon: pair.icon, selectedIcon: pair.selected });
    }
  }
  out.push({
    key: 'user',
    label: 'Account',
    icon: ICON_SVG.personOutlined,
    selectedIcon: ICON_SVG.person,
  });
  return out;
}
function useTablet(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (!TABLET_QUERY) return () => {};
      TABLET_QUERY.addEventListener('change', onChange);
      return () => TABLET_QUERY.removeEventListener('change', onChange);
    },
    () => Boolean(TABLET_QUERY?.matches),
    () => false,
  );
}

interface TabletMenuSheetProps {
  open: boolean;
  gate: GateInfo;
  onClose: () => void;
  onSwitchGate: (to: GateInfo) => void;
  onAllGates: () => void;
  onOpenPortal?: () => void;
  onSignOut: () => void;
}

export function TabletMenuSheet({
  open,
  gate,
  onClose,
  onSwitchGate,
  onAllGates,
  onOpenPortal,
  onSignOut,
}: TabletMenuSheetProps) {
  return (
    <BottomSheet
      modal
      expanded={open}
      open={open}
      headline="Gate & account"
      aria-label="Gate and account"
      onClose={onClose}
    >
      <Stack gap={10} style={{ padding: '4px 0 env(safe-area-inset-bottom)' }}>
        <GateSwitcher
          gate={gate}
          onSwitch={(to) => {
            onClose();
            onSwitchGate(to);
          }}
          onAllGates={() => {
            onClose();
            onAllGates();
          }}
        />
        <Button
          variant="tonal"
          className="dk-btn-full"
          onClick={() => {
            onClose();
            onAllGates();
          }}
        >
          All gates
        </Button>
        {onOpenPortal && (
          <Button
            variant="tonal"
            className="dk-btn-full"
            onClick={() => {
              onClose();
              onOpenPortal();
            }}
          >
            Resident Portal
          </Button>
        )}
        <Button
          variant="tonal"
          className="dk-btn-full dk-tone-error"
          onClick={() => {
            onClose();
            onSignOut();
          }}
        >
          Sign out
        </Button>
      </Stack>
    </BottomSheet>
  );
}

interface NavEntry {
  nav: NavKey;
  moreHub: boolean;
}

const PULL_WARNING = {
  residents:
    "This reads the gate's current data. Changes you haven't sent stay on top of it; anything changed both at the gate and here is listed for you to decide.",
  transactions: '',
};

interface GateAppProps {
  session: SignedIn;
  gate: GateInfo;
  initialNav?: NavKey;
  socialLinkNotice?: SocialHashNotice | null;
  onDismissSocialLinkNotice?: () => void;
  onChange: () => void;
  onOpenPortal?: () => void;
}

/**
 * The open gate: sidebar navigation and gate connection, and the page for the chosen item. On phones the sidebar is a
 * bottom tab bar (Residents, Vendors, Activity, Gate: the connection sheet, More: the hub with every other page). Back
 * closes the sheet or dock, then steps back through previously visited pages, then returns to the gate list. Read-only users see
 * every page but can't change anything (they can pull and use the cameras).
 *
 * @param props - Component props.
 * @param props.session - Authenticated user or API-key session.
 * @param props.gate - Open gate summary (`phoneNumber`, `siteName`, `role`).
 * @param props.onChange - Callback invoked when the value changes.
 * @returns Rendered React element.
 */
export function GateApp({
  session,
  gate,
  initialNav,
  socialLinkNotice = null,
  onDismissSocialLinkNotice,
  onChange,
  onOpenPortal,
}: GateAppProps) {
  const gapi = useMemo(() => gateApi(gate.phoneNumber), [gate.phoneNumber]);
  const readOnly = gate.role === 'readonly';
  const isAdmin = gate.role === 'admin';
  const [nav, setNav] = useState<NavKey>(initialNav ?? 'residents');
  const [highlight, setHighlight] = useState<string | null>(null);
  const [viewing, setViewing] = useState<SnapshotTarget | null>(null);
  const loadSnaps = useRef<() => void>(() => {});
  const afterLoad = useCallback(() => loadSnaps.current(), []);
  const {
    resources,
    data,
    residents,
    prefs,
    prefsLoaded,
    prefsRevision,
    prefsOrigin,
    savePrefs,
    prefsReloadFailed,
    prefsReloadError,
    cameras,
    loadError,
    loadData,
    loadOlder,
  } = useGateData(gapi, afterLoad);
  const prefsReload = useMemo(
    () => ({
      loaded: prefsLoaded,
      failed: prefsReloadFailed,
      error: prefsReloadError,
      revision: prefsRevision,
      origin: prefsOrigin,
      savePrefs,
      retry: loadData,
    }),
    [
      prefsLoaded,
      prefsReloadFailed,
      prefsReloadError,
      prefsRevision,
      prefsOrigin,
      savePrefs,
      loadData,
    ],
  );
  const snaps = useSnapshots(gate.phoneNumber, gapi, cameras);
  loadSnaps.current = () => {
    void snaps.load();
  };
  const [dock, setDock] = useState<DockState>('closed');
  const [moreHub, setMoreHub] = useState(false); // full-page "More" hub on phones (replaces sidebar drawer)
  const [navHistory, setNavHistory] = useState<NavEntry[]>([]);
  const navRef = useRef<NavKey>(nav);
  const moreHubRef = useRef<boolean>(moreHub);
  const navHistoryRef = useRef<NavEntry[]>(navHistory);
  navRef.current = nav;
  moreHubRef.current = moreHub;
  const [gateSheet, setGateSheet] = useState(false); // the Gate tab's sheet (phones)
  const [tabletMenuOpen, setTabletMenuOpen] = useState(false); // gate & account menu (tablets)
  const [liveRelaysSheet, setLiveRelaysSheet] = useState(false); // slide-up Live Relays sheet (phones)
  const [webSerialModal, setWebSerialModal] = useState<{
    open: boolean;
    mode: WebSerialMode;
    allowModeSwitch: boolean;
  }>({
    open: false,
    mode: 'residents',
    allowModeSwitch: false,
  });
  const [dirExportSignal, setDirExportSignal] = useState(0);
  const [txExportOpen, setTxExportOpen] = useState(false);
  const [liveCamSignal, setLiveCamSignal] = useState(0);
  const [quickJump, setQuickJump] = useState(false); // global Cmd/Ctrl+K search dialog
  const [actionInfo, setActionInfo] = useState(''); // the outcome of Reset to Gate / Send to gate (sidebar or Gate sheet)
  const [draft, setDraft] = useState<DraftActions | null>(null);
  const draftRef = useRef<DraftActions | null>(draft);
  draftRef.current = draft;
  const [pageKey, setPageKey] = useState(0); // bumped to reload the open page (its settings) after Reset to Gate
  const [error, setError] = useState('');
  const [dialog, confirm] = useConfirm();
  const leaveDraft = useCallback(async (): Promise<boolean> => {
    const count = draftRef.current?.unsaved ?? 0;
    if (count <= 0) return true;
    return confirm({
      title: 'Leave with unsaved changes?',
      body: `You have ${count} unsaved change${count === 1 ? '' : 's'} on this page. Leaving discards them.`,
      action: 'Leave',
      color: 'red',
    });
  }, [confirm]);
  /** When a pull or send finishes, the data reloads and its page shows. */
  const [gateEventGen, setGateEventGen] = useState(0);
  const gateRef = useRef(gate);
  gateRef.current = gate;
  const {
    job,
    jobObs,
    getJobObs,
    start: watchJob,
    stop: stopWatching,
    started,
    isConnected: isSseConnected,
  } = useGateJob(gate.phoneNumber, gapi, {
    onRunning: () => setDock((current) => (current === 'closed' ? 'open' : current)),
    onFinished: (finished) => {
      const nextNav: NavKey = finished.what === 'transactions' ? 'transactions' : 'residents';
      navRef.current = nextNav;
      moreHubRef.current = false;
      setMoreHub(false);
      setNav(nextNav);
      window.scrollTo(0, 0);
      void loadData();
      // Polling fallback has no `gate` SSE events, so keep session refresh when disconnected.
      if (finished.what === 'residents' && !isSseConnected()) onChange();
    },
    onFailed: () => {
      void loadData();
      if (!isSseConnected()) onChange();
    },
    onGateEvent: (binding, { isFirst }) => {
      const decision = applyGateEventDecision({
        isFirst,
        current: gateRef.current,
        next: binding,
      });
      if (decision.ignore) return;
      if (decision.bumpGateGen) setGateEventGen((n) => n + 1);
      if (decision.reloadSession) onChange();
      if (decision.reloadData) void loadData();
    },
  });

  useEffect(() => {
    document.title = `${gateLabel(gate)} · Doorking Gate`;
  }, [gate]);
  const isPhone = usePhone();
  const isTablet = useTablet();
  useEffect(() => {
    if (!isTablet) setTabletMenuOpen(false);
  }, [isTablet]);

  useEffect(() => {
    void loadData();
    watchJob();
    return stopWatching;
  }, [loadData, watchJob, stopWatching]);

  const jobStarted = () => {
    setDock('open');
    started();
  };
  const caps = gate.capabilities;
  const features = featuresOf(prefs);
  const showVendors = pageShown('vendors', features.elevators, caps);
  const effectiveNav: NavKey = pageShown(nav, features.elevators, caps) ? nav : 'residents';
  const liveRelays = liveRelaysSupported(gate);
  const isServer = serverInitiated(gate);
  const webSerial = isWebSerialSupported();
  const openWebSerial = (mode: WebSerialMode, allowModeSwitch = false) => {
    setMoreHub(false);
    setGateSheet(false);
    setWebSerialModal({ open: true, mode, allowModeSwitch });
  };
  const liveRelaysAction = liveRelays
    ? () => setLiveRelaysSheet(true)
    : !isServer && isAdmin && webSerial && caps.localRelays
      ? () => openWebSerial('relays', false)
      : undefined;

  async function pull(what: 'residents' | 'transactions') {
    setMoreHub(false);
    setGateSheet(false);
    if (!isServer) {
      if (isAdmin && webSerial) {
        openWebSerial(what, false);
        return;
      }
      setActionInfo(
        !isAdmin ? 'Ask a gate admin to pull via Local RS-232.' : LOCAL_SERIAL_UNSUPPORTED_NOTE,
      );
      return;
    }
    const whatLabel = what === 'transactions' ? 'activity' : what;
    if (
      !(await confirm({
        title: `Pull ${whatLabel} from the gate?`,
        body: PULL_WARNING[what] || undefined,
        action: `Pull ${whatLabel}`,
      }))
    )
      return;
    try {
      await gapi('POST', '/pull', { what }, { timeoutMs: TRANSFER_TIMEOUT_MS });
      jobStarted();
    } catch (err) {
      setError(errorText(err));
    }
  }

  const doAllGates = async () => {
    await api('DELETE', '/api/session/gate').catch(() => {});
    document.title = 'Doorking Gate';
    onChange();
  };
  const allGates = async () => {
    if (!(await leaveDraft())) return;
    await doAllGates();
  };
  /**
   * Opens another of the user's gates (the server session keeps the open gate; App then shows it).
   *
   * @param to - Target gate summary.
   */
  const switchGate = async (to: GateInfo) => {
    if (!(await leaveDraft())) return;
    setMoreHub(false);
    try {
      await api('PUT', '/api/session/gate', { phoneNumber: to.phoneNumber });
      onChange();
    } catch (err) {
      setError(errorText(err));
    }
  };
  const openPortal = onOpenPortal
    ? () => {
        void leaveDraft().then((ok) => {
          if (ok) onOpenPortal();
        });
      }
    : undefined;
  const signOut = async () => {
    endClientSession();
    await api('DELETE', '/api/session').catch(() => {});
    onChange();
  };
  const pushHistory = (prevNav: NavKey, prevMoreHub: boolean) => {
    const prev = navHistoryRef.current;
    const last = prev[prev.length - 1];
    if (last && last.nav === prevNav && last.moreHub === prevMoreHub) return;
    const next = [...prev, { nav: prevNav, moreHub: prevMoreHub }].slice(-MAX_NAV_HISTORY);
    navHistoryRef.current = next;
    setNavHistory(next);
  };
  /**
   * A new page starts at its top (a resident opened from Transactions scrolls itself into view instead).
   *
   * @param key - Target page key.
   */
  const doGo = (key: NavKey) => {
    if (navRef.current !== key || moreHubRef.current)
      pushHistory(navRef.current, moreHubRef.current);
    navRef.current = key;
    moreHubRef.current = false;
    setNav(key);
    setHighlight(null);
    setMoreHub(false);
    setGateSheet(false);
    setLiveRelaysSheet(false);
    window.scrollTo(0, 0);
  };
  const tryGo = async (key: NavKey): Promise<boolean> => {
    if (navRef.current === key) {
      doGo(key);
      return true;
    }
    if (!(await leaveDraft())) return false;
    doGo(key);
    return true;
  };
  const go = (key: NavKey) => {
    void tryGo(key);
  };
  const openMoreHub = () => {
    if (!moreHubRef.current) pushHistory(navRef.current, moreHubRef.current);
    moreHubRef.current = true;
    setGateSheet(false);
    setLiveRelaysSheet(false);
    setMoreHub(true);
    window.scrollTo(0, 0);
  };
  const isSubPage = (key: NavKey, hub: boolean) => isPhone && !hub && !TAB_PAGES.includes(key);
  const isPhoneSubPage = isSubPage(effectiveNav, moreHub);
  const doGoBack = (): boolean => {
    const prev = navHistoryRef.current;
    const target = prev[prev.length - 1];
    if (target) {
      const next = prev.slice(0, -1);
      navHistoryRef.current = next;
      navRef.current = target.nav;
      moreHubRef.current = target.moreHub;
      setNavHistory(next);
      setNav(target.nav);
      setMoreHub(target.moreHub);
      setHighlight(null);
      setGateSheet(false);
      window.scrollTo(0, 0);
      return next.length > 0 || isSubPage(target.nav, target.moreHub);
    }
    if (isSubPage(navRef.current, moreHubRef.current)) {
      moreHubRef.current = true;
      setGateSheet(false);
      setMoreHub(true);
      setHighlight(null);
      window.scrollTo(0, 0);
    }
    return false;
  };
  const leaveForBack = useCallback(async (): Promise<boolean> => {
    const target = navHistoryRef.current[navHistoryRef.current.length - 1];
    if (backKeepsPageMounted(navRef.current, target?.nav)) return true;
    return leaveDraft();
  }, [leaveDraft]);
  const goBack = () => {
    void leaveForBack().then((ok) => {
      if (ok) doGoBack();
    });
  };
  useBackLayer(true, doAllGates, leaveDraft);
  useBackLayer(navHistory.length > 0 || isPhoneSubPage, doGoBack, leaveForBack);
  useBackLayer(gateSheet, () => setGateSheet(false));
  useBackLayer(tabletMenuOpen, () => setTabletMenuOpen(false));
  useBackLayer(dock === 'open', () => setDock('min'));
  const openResident = (resident: ResidentRow) => {
    const targetNav: NavKey = resident.type === 'Vendor' && showVendors ? 'vendors' : 'residents';
    void leaveDraft().then((ok) => {
      if (!ok) return;
      if (navRef.current !== targetNav || moreHubRef.current)
        pushHistory(navRef.current, moreHubRef.current);
      navRef.current = targetNav;
      moreHubRef.current = false;
      setNav(targetNav);
      setMoreHub(false);
      setGateSheet(false);
      setHighlight(resident.directoryCode);
    });
  };
  const running = job?.state === 'running';
  const relays = gate.openableRelays;
  const openCardSnapshot = (target: CardSnapshotTarget) => {
    const tx = data?.transactions?.rows.find(
      (row) =>
        row.minute === target.minute && row.lookup === 'card' && row.number === target.cardNumber,
    );
    setViewing(tx ?? target);
  };

  const directory = (kind: 'residents' | 'vendors') => (
    <Directory
      key={kind}
      kind={kind}
      systemFamily={caps.systemFamily}
      entryCodeDigits={caps.entryCodeDigits}
      gatePhone={gate.phoneNumber}
      adminPhone={prefs.adminPhone || ''}
      account={gate.siteName}
      list={residents}
      tx={data?.transactions?.rows ?? null}
      highlight={highlight}
      exportSignal={dirExportSignal}
      devices={prefs.deviceAssociation || DEFAULT_DEVICE_ASSOCIATION}
      features={features}
      snaps={snaps}
      onOpenSnap={setViewing}
      gapi={gapi}
      onReload={loadData}
    />
  );
  const pages: Record<NavKey, () => ReactNode> = {
    residents: () => directory('residents'),
    vendors: () => directory('vendors'),
    transactions: () => (
      <Transactions
        tx={data?.transactions ?? null}
        apbEnabled={Boolean(data?.apbEnabled)}
        supportsApb={caps.supportsApb}
        relayLabels={prefs.relayLabels || {}}
        exportDialogOpen={txExportOpen}
        onExportDialogChange={setTxExportOpen}
        onLoadOlder={loadOlder}
        residents={residents?.rows ?? []}
        onOpenResident={openResident}
        snaps={snaps}
        onOpenSnap={setViewing}
      />
    ),
    audit: () => (
      <Audit
        gapi={gapi}
        residents={residents?.rows ?? []}
        onOpenResident={openResident}
        onOpenSnap={openCardSnapshot}
      />
    ),
    history: () => <History gapi={gapi} onReverted={loadData} />,
    schedules: () => (
      <Schedules
        gapi={gapi}
        video={snaps.video}
        serverInitiated={isServer}
        systemFamily={caps.systemFamily}
        connType={gate.connType}
        capabilities={caps}
      />
    ),
    prefs: () => (
      <SystemSettings
        gate={gate}
        phone={gate.phoneNumber}
        gapi={gapi}
        prefs={prefs}
        defaults={session.defaults}
        list={residents}
        cameras={cameras}
        user={session.user}
        isServerAdmin={session.isServerAdmin}
        emailEnabled={session.emailEnabled}
        socialConfigured={Boolean(session.social?.length)}
        hubOrigin={session.hubOrigin}
        verifiedGateCount={session.verifiedGateCount}
        onReload={loadData}
        onSessionChange={onChange}
        onJobStarted={jobStarted}
        job={job}
        jobObs={jobObs}
        getJobObs={getJobObs}
        jobRunning={job?.state === 'running'}
        gateEventGen={gateEventGen}
        transports={session.transports}
        boardModels={session.boardModels}
        boardRevisions={session.boardRevisions}
      />
    ),
    user: () => (
      <UserSettings
        session={session}
        onSaved={onChange}
        onSignOut={isPhone || isTablet ? signOut : undefined}
        socialLinkNotice={socialLinkNotice}
        onDismissSocialLinkNotice={onDismissSocialLinkNotice}
      />
    ),
    relays: () => (
      <RelaysPage
        gapi={gapi}
        prefs={prefs}
        liveRelays={liveRelays}
        connType={gate.connType}
        capabilities={caps}
        boardRevision={gate.boardRevision}
        openableRelays={gate.openableRelays}
        dkCloudEnabled={gate.dkCloudEnabled === true}
        onOpenWebSerialRelays={() => openWebSerial('relays', false)}
        onReload={async () => {
          onChange();
          await loadData();
        }}
      />
    ),
    relaySettings: () => (
      <RelaySettingsPage
        gapi={gapi}
        prefs={prefs}
        connType={gate.connType}
        capabilities={caps}
        openableRelays={gate.openableRelays}
        dkCloudEnabled={gate.dkCloudEnabled === true}
        onReload={async () => {
          onChange();
          await loadData();
        }}
      />
    ),
    display: () => <DisplayPage gapi={gapi} onReload={loadData} capabilities={caps} />,
    holdOpen: () => (
      <HoldOpenPage
        gapi={gapi}
        relays={relays}
        relayLabels={prefs.relayLabels || {}}
        prefs={prefs}
      />
    ),
    holidays: () => <HolidaysPage gapi={gapi} prefs={prefs} />,
    security: () => (
      <SecurityPage
        gapi={gapi}
        floors={features.floors}
        relays={relays}
        relayLabels={prefs.relayLabels || {}}
        prefs={prefs}
      />
    ),
    facility: () => <FacilityPage gapi={gapi} />,
    elevator: () => <ElevatorPage gapi={gapi} />,
    relayElevator: () => <RelayElevatorPage gapi={gapi} prefs={prefs} />,
    apb: () => (
      <ApbPage gapi={gapi} relayLabels={prefs.relayLabels || {}} relays={relays} prefs={prefs} />
    ),
    deviceAssociation: () => <DeviceAssociation prefs={prefs} gapi={gapi} onSaved={loadData} />,
    gateSettings: () => <GateSettingsPage gapi={gapi} onReload={loadData} capabilities={caps} />,
  };
  const page = <Fragment key={pageKey}>{pages[effectiveNav]()}</Fragment>;
  /**
   * The working copy's state under the gate's name (phones: in the top bar), and Reset to gate / Send to gate in the
   * sidebar's gate connection (phones: the Gate sheet); the pages leave them out.
   */
  const workingCopy = workingCopyState(residents ? residents.cache : null);
  const afterReset = async () => {
    await loadData();
    setPageKey((key) => key + 1);
  };
  const actions = useGateActions({
    gapi,
    workingCopy,
    hasWorkingCopy: Boolean(residents),
    running,
    job,
    gateEventGen,
    onReset: afterReset,
    onJobStarted: jobStarted,
    onNotify: setActionInfo,
    fullImageSync: fullImageSync(gate),
    systemFamily: caps.systemFamily,
  });
  const openGateSheet = () => {
    setGateSheet(true);
  };
  const boardTabs = useMemo(
    () => BOARD_SETTING_TABS.filter((t) => pageShown(t.key, features.elevators, caps)),
    [features.elevators, caps],
  );

  const confirmedDraft: DraftActions | null = useMemo(
    () =>
      draft
        ? {
            ...draft,
            discard: () => {
              void confirm({
                title: 'Discard unsaved changes?',
                body: `This discards ${draft.unsaved} unsaved change${draft.unsaved === 1 ? '' : 's'} on this page.`,
                action: 'Discard',
                color: 'red',
              }).then((ok) => {
                if (ok) draft.discard();
              });
            },
          }
        : null,
    [draft, confirm],
  );
  const railItems = useMemo(
    () => tabletRailItems(features.elevators, caps),
    [features.elevators, caps],
  );

  const hasPortalUnit =
    Boolean(
      prefs.residentPortal?.enabled &&
      residents?.rows?.some((r) => r.portalEnabled && r.portalUsername === session.user),
    ) || Boolean(session.hasPortalUnit);

  return (
    <div className="app">
      {dialog}
      {actions.dialog}
      {isPhone && (
        <PhoneTopBar
          gateName={gateLabel(gate)}
          logoUrl={gate.logoUrl}
          logoDarkUrl={gate.logoDarkUrl}
          bannerUrl={gate.bannerUrl}
          bannerDarkUrl={gate.bannerDarkUrl}
          logoMode={gate.logoMode}
          pageTitle={isPhoneSubPage ? PAGE_TITLES[effectiveNav] : undefined}
          onBack={isPhoneSubPage ? goBack : undefined}
          workingCopy={workingCopy}
          running={running}
          rightAction={
            <Inline gap={0} align="center" style={{ flexShrink: 0 }}>
              <IconButton
                aria-label="Quick search"
                icon={ICON_SVG.search}
                onClick={() => setQuickJump(true)}
              />
              {moreHub ? (
                cameras ? (
                  <IconButton
                    aria-label="Live camera view"
                    icon={ICON_SVG.videocamOutlined}
                    onClick={() => setLiveCamSignal((n) => n + 1)}
                  />
                ) : null
              ) : !isPhoneSubPage &&
                (effectiveNav === 'residents' || effectiveNav === 'vendors') ? (
                <IconButton
                  aria-label={
                    effectiveNav === 'vendors' ? 'Export vendors CSV' : 'Export residents CSV'
                  }
                  icon={ICON_SVG.downloadOutlined}
                  disabled={!residents}
                  onClick={() => setDirExportSignal((n) => n + 1)}
                />
              ) : !isPhoneSubPage && effectiveNav === 'transactions' ? (
                <IconButton
                  aria-label="Export CSV or download cameras"
                  icon={ICON_SVG.downloadOutlined}
                  onClick={() => setTxExportOpen(true)}
                />
              ) : null}
              {hasPortalUnit && openPortal && (
                <IconButton
                  aria-label="Switch to resident portal"
                  icon={ICON_SVG.swapHorizOutlined}
                  onClick={openPortal}
                />
              )}
            </Inline>
          }
          onOpenGate={openGateSheet}
        />
      )}
      {!isPhone && isTablet && (
        <aside
          style={{
            position: 'sticky',
            top: 0,
            height: '100dvh',
            flexShrink: 0,
            overflowY: 'auto',
            paddingLeft: 'env(safe-area-inset-left)',
            backgroundColor: 'var(--mtrl-sys-color-surface-container-low)',
            borderRight: '1px solid var(--mtrl-sys-color-outline-variant)',
          }}
        >
          <NavigationRail
            aria-label="Gate navigation"
            value={railItems.some((item) => item.key === effectiveNav) ? effectiveNav : null}
            noToggle
            header={
              <div
                style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'center' }}
              >
                <IconButton
                  aria-label="Quick search"
                  icon={ICON_SVG.search}
                  onClick={() => setQuickJump(true)}
                />
                <IconButton
                  aria-label="Open gate connection"
                  icon={ICON_SVG.fenceOutlined}
                  onClick={openGateSheet}
                />
                <IconButton
                  aria-label="Gate and account menu"
                  icon={ICON_SVG.moreHoriz}
                  onClick={() => setTabletMenuOpen(true)}
                />
              </div>
            }
            onChange={(event) => {
              const next = event.detail.value;
              if (railItems.some((item) => item.key === next)) {
                go(next as NavKey);
              }
            }}
          >
            {railItems.map((item) => (
              <NavigationRailItem
                key={item.key}
                value={item.key}
                label={item.label}
                icon={item.icon}
                selectedIcon={item.selectedIcon}
              />
            ))}
          </NavigationRail>
        </aside>
      )}
      {!isPhone && !isTablet && (
        <aside className="sidebar">
          <SidebarItems
            gate={gate}
            user={session.user}
            page={effectiveNav}
            elevators={features.elevators}
            capabilities={caps}
            job={job}
            progressShown={dock !== 'closed'}
            actions={actions}
            readOnly={readOnly}
            isAdmin={isAdmin}
            workingCopy={workingCopy}
            draft={confirmedDraft}
            onGo={go}
            onOpenSearch={() => {
              setMoreHub(false);
              setQuickJump(true);
            }}
            onSwitchGate={switchGate}
            onAllGates={allGates}
            onPull={pull}
            onShowProgress={() => setDock('open')}
            onNotify={setActionInfo}
            onOpenPortal={hasPortalUnit ? openPortal : undefined}
            onOpenWebSerial={openWebSerial}
            onSignOut={signOut}
          />
        </aside>
      )}
      <main className="content">
        {(isPhone || isTablet) && !moreHub && isBoardSettingPage(effectiveNav) && (
          <div
            style={{
              borderBottom: '1px solid var(--mtrl-sys-color-outline-variant)',
              marginInline: isPhone ? -16 : -28,
              marginBottom: 16,
            }}
          >
            <Tabs
              value={effectiveNav}
              scrollable
              aria-label="Board Settings sections"
              onChange={(event) => {
                const next = event.detail.value;
                if (next && boardTabs.some((t) => t.key === next)) go(next as NavKey);
              }}
            >
              {boardTabs.map((t) => (
                <Tab key={t.key} value={t.key} label={t.label} />
              ))}
            </Tabs>
          </div>
        )}
        {readOnly && effectiveNav !== 'user' && !moreHub && (
          <Alert severity="info" style={{ marginBottom: 16 }}>
            Read only: you can look at everything, pull from the gate and use the cameras. Ask a
            gate admin to make changes.
          </Alert>
        )}
        {gate.role === 'editor' && effectiveNav !== 'user' && !moreHub && (
          <Alert severity="info" style={{ marginBottom: 16 }}>
            Editor access: your edits save to the working copy. Ask a gate admin to review and click{' '}
            <strong>Send to gate</strong>.
          </Alert>
        )}
        {[error, loadError].filter(Boolean).map((text) => (
          <Alert key={text} severity="error" style={{ marginBottom: 16 }}>
            {text}
          </Alert>
        ))}
        {actionInfo && (
          <Alert severity="info" style={{ marginBottom: 16 }} onClose={() => setActionInfo('')}>
            {actionInfo}
          </Alert>
        )}
        {isPhone && moreHub && (
          <PhoneMorePage
            gate={gate}
            user={session.user}
            onGo={go}
            onLiveRelays={liveRelaysAction}
            onAllGates={allGates}
            onOpenPortal={hasPortalUnit ? openPortal : undefined}
          />
        )}
        <div hidden={isPhone && moreHub}>
          <GateResourcesContext.Provider value={resources}>
            <GateEventGenContext.Provider value={gateEventGen}>
              <PrefsReloadContext.Provider value={prefsReload}>
                <GateCapabilitiesContext.Provider value={caps}>
                  <GateRoleContext.Provider value={gate.role}>
                    <ReadOnlyContext.Provider value={readOnly}>
                      <WorkingCopySavedContext.Provider value={loadData}>
                        <DraftActionsContext.Provider value={setDraft}>
                          <DisabledFieldset
                            disabled={
                              (readOnly && EDIT_PAGES.includes(effectiveNav)) ||
                              (!isAdmin && ADMIN_ONLY_PAGES.includes(effectiveNav))
                            }
                          >
                            {page}
                          </DisabledFieldset>
                        </DraftActionsContext.Provider>
                      </WorkingCopySavedContext.Provider>
                    </ReadOnlyContext.Provider>
                  </GateRoleContext.Provider>
                </GateCapabilitiesContext.Provider>
              </PrefsReloadContext.Provider>
            </GateEventGenContext.Provider>
          </GateResourcesContext.Provider>
        </div>
      </main>
      {(isPhone || isTablet) && (
        <>
          <GateSheet
            open={gateSheet}
            onOpenChange={setGateSheet}
            actions={actions}
            job={job}
            readOnly={readOnly}
            isAdmin={isAdmin}
            workingCopy={workingCopy}
            draft={confirmedDraft}
            onPull={pull}
            onShowProgress={() => setDock('open')}
            onLiveRelays={liveRelaysAction}
            onNotify={setActionInfo}
            serverInitiated={isServer}
            connType={gate.connType}
            systemFamily={caps.systemFamily}
            capabilities={caps}
            boardRevision={gate.boardRevision}
            writesEnabled={caps.writesEnabled}
            onOpenWebSerial={(mode) => openWebSerial(mode, false)}
          />
          {isTablet && (
            <TabletMenuSheet
              open={tabletMenuOpen}
              gate={gate}
              onClose={() => setTabletMenuOpen(false)}
              onSwitchGate={(to) => {
                void switchGate(to);
              }}
              onAllGates={() => {
                void allGates();
              }}
              onOpenPortal={hasPortalUnit ? openPortal : undefined}
              onSignOut={() => {
                void signOut();
              }}
            />
          )}
          {liveRelays && (
            <GateResourcesContext.Provider value={resources}>
              <GateEventGenContext.Provider value={gateEventGen}>
                <PrefsReloadContext.Provider value={prefsReload}>
                  <LiveRelaysSheet
                    open={liveRelaysSheet}
                    onOpenChange={setLiveRelaysSheet}
                    gapi={gapi}
                    prefs={prefs}
                    isAdmin={isAdmin}
                    systemFamily={caps.systemFamily}
                    capabilities={caps}
                    openableRelays={gate.openableRelays}
                    onReload={loadData}
                  />
                </PrefsReloadContext.Provider>
              </GateEventGenContext.Provider>
            </GateResourcesContext.Provider>
          )}
        </>
      )}
      {isPhone && (
        <PhoneTabBar
          page={effectiveNav}
          showVendors={showVendors}
          menuOpen={moreHub}
          gateOpen={gateSheet}
          running={running}
          unsavedCount={draft?.unsaved ?? 0}
          onGo={go}
          onOpenGate={openGateSheet}
          onOpenMore={openMoreHub}
        />
      )}
      <WebSerialModal
        open={webSerialModal.open}
        mode={webSerialModal.mode}
        allowModeSwitch={webSerialModal.allowModeSwitch}
        gate={gate}
        gapi={gapi}
        prefs={prefs}
        capabilities={caps}
        canSend={canLocalSerialSend(workingCopy)}
        otherJobRunning={running}
        job={job}
        gateEventGen={gateEventGen}
        isAdmin={isAdmin}
        readOnly={readOnly}
        onClose={() => setWebSerialModal((cur) => ({ ...cur, open: false }))}
        onSynced={async (msg) => {
          setActionInfo(msg);
          await loadData();
        }}
      />
      <QuickJump
        open={quickJump}
        onOpenChange={setQuickJump}
        residents={residents?.rows ?? []}
        transactions={data?.transactions?.rows ?? []}
        elevators={features.elevators}
        capabilities={caps}
        onGoPage={go}
        onOpenResident={openResident}
        onOpenTransaction={(tx) => {
          void tryGo('transactions').then((ok) => {
            if (ok && cameras && tx.camera) setViewing(tx);
          });
        }}
      />
      <JobDock
        job={job}
        state={dock}
        onState={setDock}
        isAdmin={isAdmin}
        onPull={() => {
          void pull('residents');
        }}
        onRetry={
          isAdmin
            ? () => {
                void actions.send();
              }
            : undefined
        }
        onOverwrite={
          isAdmin
            ? () => {
                void actions.overwrite({ cloud: job?.recovery === 'overwrite' });
              }
            : undefined
        }
      />
      <SnapViewer target={viewing} snaps={snaps} onClose={() => setViewing(null)} />
      {cameras && (
        <LiveView
          phone={gate.phoneNumber}
          settings={cameras}
          hideFloatingToggle={isPhone}
          openSignal={liveCamSignal}
        />
      )}
    </div>
  );
}
