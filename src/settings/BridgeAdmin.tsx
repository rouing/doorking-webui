/**
 * @module web/ui/settings/BridgeAdmin
 *
 * Capability-aware Remote Administration panel for a Serial Bridge (`Wave 11`, `Section 7.5.1`).
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { Button, IconButton, LoadingIndicator, Tooltip } from 'material/react';
import type {
  BridgeAdminConfig,
  BridgeAdminConfigUpdate,
  BridgeAdminStatus,
  BridgeAuditEvent,
  BridgeConfigTrialStatus,
  BridgeCoredumpSummary,
  BridgeDeviceInfo,
  BridgeLocalAuthGrant,
  BridgeLocalUserReveal,
  BridgeLogLevel,
  BridgeLogsPage,
  BridgeRtcInfo,
} from '../types.ts';
import {
  bridgeAdminApi,
  downloadBridgeCoredump,
  eraseBridgeCoredump,
  errorText,
  getBridgeCoredumpSummary,
  getBridgeRtc,
  setBridgeBle,
  setBridgeLogLevel,
  setBridgeRtc,
} from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { triggerBlobDownload } from '../lib/download.ts';
import { isAbortError, runWhileCurrent, useRequestGuard } from '../lib/request-guard.ts';
import { detectUsbRadioKind } from '../lib/shared.ts';
import {
  configDiffNeedsRestart,
  buildBridgeConfigDiff,
  getBridgeStatusDisplayModel,
  validateBridgeConfigDraft,
} from './bridge-admin-helpers.ts';
import {
  isPageHidden,
  MAX_POLL_ERRORS,
  type AdminTab,
  type BridgeAdminFeedback,
} from './bridge-admin/shared.ts';
import { StatusTab } from './bridge-admin/StatusTab.tsx';
import { LogsTab } from './bridge-admin/LogsTab.tsx';
import { NetworkTab } from './bridge-admin/NetworkTab.tsx';
import { DeviceTab } from './bridge-admin/DeviceTab.tsx';
import { RadioTab } from './bridge-admin/RadioTab.tsx';
import { OtaTab } from './bridge-admin/OtaTab.tsx';
import { AuditTab } from './bridge-admin/AuditTab.tsx';
import { useBridgeAdminRadio } from './bridge-admin/useBridgeAdminRadio.ts';
import { useBridgeAdminOta } from './bridge-admin/useBridgeAdminOta.ts';
import { Alert, ICON_SVG, Inline, Stack, usePageDisabled } from '../ui/index.ts';

export type { AdminTab } from './bridge-admin/shared.ts';

const ADMIN_TAB_ITEMS: ReadonlyArray<{ value: AdminTab; label: string }> = [
  { value: 'status', label: 'Status' },
  { value: 'logs', label: 'Logs' },
  { value: 'network', label: 'Network & server' },
  { value: 'device', label: 'Device Settings' },
  { value: 'radio', label: 'Radio & AT' },
  { value: 'ota', label: 'Firmware OTA' },
  { value: 'audit', label: 'Audit' },
];

interface BridgeAdminProps {
  phone: string;
  bridge: BridgeDeviceInfo;
  isServerAdmin?: boolean;
  jobRunning?: boolean;
  initialTab?: AdminTab;
  onClose?: () => void;
  onChanged?: () => void;
  onStatusSynced?: (patch: { serialReady: boolean; firmware: string }) => void;
  onRevoke?: () => void;
  onForget?: () => void;
  actionBusy?: boolean;
  forgetBlocked?: boolean;
  forgetTitle?: string;
}

/**
 * Capability-aware Bridge Admin panel for a selected `(gatePhone, bridge)`.
 */
export function BridgeAdmin({
  phone,
  bridge,
  isServerAdmin = false,
  jobRunning = false,
  initialTab = 'status',
  onClose,
  onChanged,
  onStatusSynced,
  onRevoke,
  onForget,
  actionBusy = false,
  forgetBlocked = false,
  forgetTitle = 'Remove this bridge registration',
}: BridgeAdminProps) {
  const client = useMemo(() => bridgeAdminApi(phone, bridge.id), [phone, bridge.id]);
  const onStatusSyncedRef = useRef(onStatusSynced);
  onStatusSyncedRef.current = onStatusSynced;
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  const mountedRef = useRef(true);
  const loadGenerationRef = useRef(0);
  const statusGuard = useRequestGuard();
  const logsGuard = useRequestGuard();
  const configGuard = useRequestGuard();
  const rtcGuard = useRequestGuard();
  const coredumpGuard = useRequestGuard();
  const auditGuard = useRequestGuard();
  const attemptedTabsRef = useRef<Set<string>>(new Set());

  const pageDisabled = usePageDisabled();
  const radioTipId = useId();
  const refreshTipId = useId();
  const [dialog, confirm] = useConfirm();
  const [tab, setTab] = useState<AdminTab>(initialTab);
  const [feedback, setFeedback] = useState<BridgeAdminFeedback | null>(null);

  // Status, Logs, Config/Trial
  const [status, setStatus] = useState<BridgeAdminStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [logs, setLogs] = useState<BridgeLogsPage | null>(null);
  const [logsSince, setLogsSince] = useState('0');
  const [logsMax, setLogsMax] = useState('2048');
  const [logsLoading, setLogsLoading] = useState(false);
  const [config, setConfig] = useState<BridgeAdminConfig | null>(null);
  const [configDraft, setConfigDraft] = useState<BridgeAdminConfig | null>(null);
  const [configLoading, setConfigLoading] = useState(false);
  const [configSaving, setConfigSaving] = useState(false);
  const [useMdnsOverride, setUseMdnsOverride] = useState(false);
  const [bleBusy, setBleBusy] = useState(false);
  const [trial, setTrial] = useState<BridgeConfigTrialStatus | null>(null);
  const trialTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const trialErrorsRef = useRef(0);

  // Device Settings
  const [rtc, setRtc] = useState<BridgeRtcInfo | null>(null);
  const [rtcLoading, setRtcLoading] = useState(false);
  const [rtcBusy, setRtcBusy] = useState(false);
  const [rtcInput, setRtcInput] = useState('');
  const [syslogSaving, setSyslogSaving] = useState(false);
  const [logLevelTag, setLogLevelTag] = useState('*');
  const [logLevelValue, setLogLevelValue] = useState<BridgeLogLevel>('info');
  const [logLevelBusy, setLogLevelBusy] = useState(false);
  const [coredump, setCoredump] = useState<BridgeCoredumpSummary | null>(null);
  const [coredumpLoading, setCoredumpLoading] = useState(false);
  const [coredumpBusy, setCoredumpBusy] = useState(false);

  // Local auth & audit
  const [grantTtlS, setGrantTtlS] = useState(300);
  const [grantBusy, setGrantBusy] = useState(false);
  const [grantResult, setGrantResult] = useState<BridgeLocalAuthGrant | null>(null);
  const [breakGlassBusy, setBreakGlassBusy] = useState(false);
  const [breakGlassResult, setBreakGlassResult] = useState<BridgeLocalUserReveal | null>(null);
  const [copiedSecret, setCopiedSecret] = useState<string | null>(null);
  const [auditEvents, setAuditEvents] = useState<BridgeAuditEvent[] | null>(null);
  const [auditNextBefore, setAuditNextBefore] = useState<number | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);

  const effectiveBridge = useMemo<BridgeDeviceInfo>(() => {
    if (!status) return bridge;
    return {
      ...bridge,
      boardVariant: status.boardVariant,
      chipRev: status.chipRev,
      keySource: status.keySource,
      features: status.features,
      firmware: status.firmware ?? bridge.firmware,
      radio: status.radio.state ?? bridge.radio,
    };
  }, [bridge, status]);

  const detectedRadio = detectUsbRadioKind(status?.serial);

  const stopTrialPolling = useCallback(() => {
    if (trialTimerRef.current !== null) {
      clearTimeout(trialTimerRef.current);
      trialTimerRef.current = null;
    }
    trialErrorsRef.current = 0;
  }, []);

  const loadStatus = useCallback(async () => {
    const token = statusGuard.begin();
    setStatusLoading(true);
    try {
      const reply = await client.getStatus(token.signal);
      if (!mountedRef.current || !token.isCurrent()) return;
      setStatus(reply);
      onStatusSyncedRef.current?.({ serialReady: reply.serial.ready, firmware: reply.firmware });
    } catch (err) {
      if (isAbortError(err) || !mountedRef.current || !token.isCurrent()) return;
      setFeedback({ severity: 'error', text: `Could not load bridge status: ${errorText(err)}` });
    } finally {
      token.done();
      if (mountedRef.current && token.isCurrent()) setStatusLoading(false);
    }
  }, [client, statusGuard]);

  const radio = useBridgeAdminRadio({
    phone,
    bridge,
    effectiveBridge,
    jobRunning,
    client,
    mountedRef,
    confirm,
    setFeedback,
    onChanged,
    loadStatus,
  });
  const { adminState, resetRadio, loadRadio, radioInfo, radioLoading } = radio;

  const ota = useBridgeAdminOta({
    tab,
    bridge,
    effectiveBridge,
    gatePhone: phone,
    isServerAdmin,
    client,
    mountedRef,
    onChangedRef,
    confirm,
    setFeedback,
    loadStatus,
  });
  const {
    stopOtaPolling,
    resetOta,
    loadOtaData,
    loadGithubLatest,
    otaReleases,
    otaReleasesLoading,
  } = ota;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadGenerationRef.current += 1;
      stopTrialPolling();
      stopOtaPolling();
    };
  }, [stopOtaPolling, stopTrialPolling]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);
  useEffect(() => {
    if (tab === 'radio' && status && !detectedRadio) setTab('status');
  }, [detectedRadio, status, tab]);

  useEffect(() => {
    loadGenerationRef.current += 1;
    attemptedTabsRef.current.clear();
    statusGuard.abort();
    logsGuard.abort();
    configGuard.abort();
    rtcGuard.abort();
    coredumpGuard.abort();
    auditGuard.abort();
    stopTrialPolling();
    resetOta();
    resetRadio();
    setStatus(null);
    setLogs(null);
    setConfig(null);
    setConfigDraft(null);
    setUseMdnsOverride(false);
    setTrial(null);
    setRtc(null);
    setRtcInput('');
    setLogLevelTag('*');
    setLogLevelValue('info');
    setCoredump(null);
    setGrantResult(null);
    setBreakGlassResult(null);
    setAuditEvents(null);
    setAuditNextBefore(null);
    setStatusLoading(false);
    setLogsLoading(false);
    setConfigLoading(false);
    setRtcLoading(false);
    setCoredumpLoading(false);
    setAuditLoading(false);
    setFeedback(null);
  }, [
    auditGuard,
    bridge.id,
    configGuard,
    coredumpGuard,
    logsGuard,
    resetOta,
    resetRadio,
    rtcGuard,
    statusGuard,
    stopTrialPolling,
  ]);

  const loadLogs = useCallback(
    async (sinceOverride?: number) => {
      const token = logsGuard.begin();
      setLogsLoading(true);
      try {
        const parsedSince = sinceOverride ?? Math.max(0, Number.parseInt(logsSince, 10) || 0);
        const parsedMax = Math.min(2048, Math.max(1, Number.parseInt(logsMax, 10) || 2048));
        const reply = await client.getLogs(parsedSince, parsedMax, token.signal);
        if (!mountedRef.current || !token.isCurrent()) return;
        setLogs(reply);
        setLogsSince(String(parsedSince));
      } catch (err) {
        if (isAbortError(err) || !mountedRef.current || !token.isCurrent()) return;
        setFeedback({
          severity: 'error',
          text: `Could not load bridge logs: ${errorText(err)}`,
          offerStatus: true,
        });
      } finally {
        token.done();
        if (mountedRef.current && token.isCurrent()) setLogsLoading(false);
      }
    },
    [client, logsGuard, logsMax, logsSince],
  );

  const loadConfig = useCallback(async () => {
    const token = configGuard.begin();
    setConfigLoading(true);
    try {
      const reply = await client.getConfig(token.signal);
      if (!mountedRef.current || !token.isCurrent()) return;
      setConfig(reply);
      setConfigDraft(reply);
      setUseMdnsOverride(Boolean(reply.mdnsHostname));
    } catch (err) {
      if (isAbortError(err) || !mountedRef.current || !token.isCurrent()) return;
      setFeedback({
        severity: 'error',
        text: `Could not load bridge config: ${errorText(err)}`,
        offerStatus: true,
      });
    } finally {
      token.done();
      if (mountedRef.current && token.isCurrent()) setConfigLoading(false);
    }
  }, [client, configGuard]);

  const loadRtc = useCallback(async () => {
    const token = rtcGuard.begin();
    setRtcLoading(true);
    try {
      const reply = await getBridgeRtc(phone, bridge.id, token.signal);
      if (!mountedRef.current || !token.isCurrent()) return;
      setRtc(reply);
    } catch (err) {
      if (isAbortError(err) || !mountedRef.current || !token.isCurrent()) return;
      setFeedback({
        severity: 'error',
        text: `Could not load bridge RTC: ${errorText(err)}`,
        offerStatus: true,
      });
    } finally {
      token.done();
      if (mountedRef.current && token.isCurrent()) setRtcLoading(false);
    }
  }, [bridge.id, phone, rtcGuard]);

  const loadCoredump = useCallback(async () => {
    const token = coredumpGuard.begin();
    setCoredumpLoading(true);
    try {
      const reply = await getBridgeCoredumpSummary(phone, bridge.id, token.signal);
      if (!mountedRef.current || !token.isCurrent()) return;
      setCoredump(reply);
    } catch (err) {
      if (isAbortError(err) || !mountedRef.current || !token.isCurrent()) return;
      setFeedback({
        severity: 'error',
        text: `Could not check bridge core dump: ${errorText(err)}`,
        offerStatus: true,
      });
    } finally {
      token.done();
      if (mountedRef.current && token.isCurrent()) setCoredumpLoading(false);
    }
  }, [bridge.id, coredumpGuard, phone]);

  const loadAudit = useCallback(
    async (before?: number | null) => {
      const token = auditGuard.begin();
      setAuditLoading(true);
      try {
        const reply = await client.getAudit(50, before, token.signal);
        if (!mountedRef.current || !token.isCurrent()) return;
        setAuditEvents((prev) =>
          before !== undefined && before !== null && prev
            ? [...prev, ...reply.entries]
            : reply.entries,
        );
        setAuditNextBefore(reply.nextBefore);
      } catch (err) {
        if (isAbortError(err) || !mountedRef.current || !token.isCurrent()) return;
        setFeedback({
          severity: 'error',
          text: `Could not load bridge audit log: ${errorText(err)}`,
        });
      } finally {
        token.done();
        if (mountedRef.current && token.isCurrent()) setAuditLoading(false);
      }
    },
    [auditGuard, client],
  );

  const pollTrial = useCallback(async () => {
    if (!mountedRef.current) return;
    if (isPageHidden()) {
      trialTimerRef.current = setTimeout(() => {
        void pollTrial();
      }, 3000);
      return;
    }
    try {
      const next = await client.getConfigTrial();
      if (!mountedRef.current) return;
      trialErrorsRef.current = 0;
      setTrial(next);
      if (next.status !== 'pending') {
        stopTrialPolling();
        if (next.status === 'committed') {
          setFeedback({
            severity: 'success',
            text: 'New network/server settings committed after bridge reconnect.',
          });
          onChangedRef.current?.();
          void loadStatus();
          void loadConfig();
        } else if (next.status === 'reverted' || next.status === 'timed_out') {
          setFeedback({
            severity: 'warning',
            text: 'Bridge did not confirm within 5 minutes and reverted to the previous settings.',
          });
          onChangedRef.current?.();
          void loadStatus();
          void loadConfig();
        }
        return;
      }
    } catch (err) {
      if (!mountedRef.current) return;
      trialErrorsRef.current += 1;
      if (trialErrorsRef.current >= MAX_POLL_ERRORS) {
        stopTrialPolling();
        setFeedback({
          severity: 'error',
          text: `Stopped polling config trial after ${MAX_POLL_ERRORS} consecutive errors: ${errorText(err)}`,
          offerStatus: true,
        });
        return;
      }
    }
    if (mountedRef.current) {
      trialTimerRef.current = setTimeout(() => {
        void pollTrial();
      }, 3000);
    }
  }, [client, loadConfig, loadStatus, stopTrialPolling]);

  useEffect(() => {
    const attemptKey = `${bridge.id}:${tab}`;
    if (attemptedTabsRef.current.has(attemptKey)) return;
    if (tab === 'audit' && !auditEvents && !auditLoading) {
      attemptedTabsRef.current.add(attemptKey);
      void loadAudit();
      return;
    }
    if (tab === 'ota' && !otaReleases && !otaReleasesLoading) {
      attemptedTabsRef.current.add(attemptKey);
      void loadOtaData();
      return;
    }
    if (adminState.readsDisabled) return;
    if (tab === 'status' && !status && !statusLoading) {
      attemptedTabsRef.current.add(attemptKey);
      void loadStatus();
    } else if (tab === 'logs' && !logs && !logsLoading) {
      attemptedTabsRef.current.add(attemptKey);
      void loadLogs(0);
    } else if (tab === 'network') {
      attemptedTabsRef.current.add(attemptKey);
      const needsBleStatus =
        (effectiveBridge.features ?? []).includes('ble') &&
        (effectiveBridge.features ?? []).includes('device_admin') &&
        !status &&
        !statusLoading;
      const gen = loadGenerationRef.current;
      const steps: Array<() => Promise<void>> = [];
      if (!config && !configLoading) steps.push(loadConfig);
      if (needsBleStatus) steps.push(loadStatus);
      void runWhileCurrent(() => loadGenerationRef.current === gen, steps);
    } else if (tab === 'device') {
      attemptedTabsRef.current.add(attemptKey);
      const hasDeviceAdmin = (effectiveBridge.features ?? []).includes('device_admin');
      const gen = loadGenerationRef.current;
      const steps: Array<() => Promise<void>> = [];
      if (!config && !configLoading) steps.push(loadConfig);
      if (hasDeviceAdmin && !rtc && !rtcLoading) steps.push(loadRtc);
      if (hasDeviceAdmin && !coredump && !coredumpLoading) steps.push(loadCoredump);
      void runWhileCurrent(() => loadGenerationRef.current === gen, steps);
    } else if (tab === 'radio' && !radioInfo && !radioLoading && detectedRadio === 'waveshare') {
      attemptedTabsRef.current.add(attemptKey);
      void loadRadio();
    }
  }, [
    adminState.readsDisabled,
    auditEvents,
    auditLoading,
    bridge.id,
    config,
    configLoading,
    coredump,
    coredumpLoading,
    detectedRadio,
    effectiveBridge.features,
    loadAudit,
    loadConfig,
    loadCoredump,
    loadLogs,
    loadOtaData,
    loadRadio,
    loadRtc,
    loadStatus,
    logs,
    logsLoading,
    otaReleases,
    otaReleasesLoading,
    radioInfo,
    radioLoading,
    rtc,
    rtcLoading,
    status,
    statusLoading,
    tab,
  ]);

  const configErrors = useMemo(
    () => (configDraft ? validateBridgeConfigDraft(configDraft) : {}),
    [configDraft],
  );
  const configDiff = useMemo(
    () => (config && configDraft ? buildBridgeConfigDiff(config, configDraft) : {}),
    [config, configDraft],
  );
  const configHasChanges = Object.keys(configDiff).length > 0;
  const configHasErrors = Object.keys(configErrors).length > 0;
  const configNeedsRestart = useMemo(() => configDiffNeedsRestart(configDiff), [configDiff]);

  const syslogDiff = useMemo<BridgeAdminConfigUpdate>(() => {
    if (!config || !configDraft) return {};
    const d: BridgeAdminConfigUpdate = {};
    if (
      configDraft.syslogEnabled !== undefined &&
      configDraft.syslogEnabled !== config.syslogEnabled
    )
      d.syslogEnabled = configDraft.syslogEnabled;
    if (configDraft.syslogHost !== undefined) {
      const nextHost = configDraft.syslogHost.trim();
      if (nextHost !== (config.syslogHost ?? '').trim()) d.syslogHost = nextHost;
    }
    if (configDraft.syslogPort !== undefined && configDraft.syslogPort !== config.syslogPort)
      d.syslogPort = configDraft.syslogPort;
    return d;
  }, [config, configDraft]);
  const syslogHasChanges = Object.keys(syslogDiff).length > 0;
  const syslogHasErrors = Boolean(configErrors.syslogHost || configErrors.syslogPort);

  const bleFeatureSupported = useMemo(() => {
    const feats = effectiveBridge.features ?? [];
    return feats.includes('ble') && feats.includes('device_admin');
  }, [effectiveBridge.features]);

  const handleToggleBle = async (enabled: boolean) => {
    if (adminState.writesDisabled || bleBusy) return;
    setBleBusy(true);
    setFeedback(null);
    try {
      const reply = await setBridgeBle(phone, bridge.id, enabled);
      if (!mountedRef.current) return;
      const nextActive = reply.bleActive ?? enabled;
      setStatus((prev) => (prev ? { ...prev, bleActive: nextActive } : prev));
      setFeedback({
        severity: 'success',
        text: `Bluetooth provisioning (BLE) ${nextActive ? 'enabled' : 'disabled'}.`,
      });
    } catch (err) {
      if (mountedRef.current)
        setFeedback({
          severity: 'error',
          text: `Could not toggle BLE: ${errorText(err)}`,
          offerStatus: true,
        });
    } finally {
      if (mountedRef.current) setBleBusy(false);
    }
  };

  const handleSaveConfig = async () => {
    if (
      !configDraft ||
      adminState.writesDisabled ||
      configSaving ||
      !configHasChanges ||
      configHasErrors
    )
      return;
    if (configNeedsRestart) {
      const ok = await confirm({
        title: `Save network & server settings for "${bridge.name}"?`,
        body: 'The bridge restarts. It keeps the new settings only if it completes welcome within 5 minutes; otherwise it goes back to the previous ones.',
        action: 'Save & restart',
      });
      if (!ok) return;
    }
    setConfigSaving(true);
    setFeedback(null);
    try {
      const reply = await client.setConfig(configDiff);
      if (reply.restarting) {
        setTrial({
          status: 'pending',
          trialSeconds: reply.trialSeconds ?? 300,
          remainingS: reply.trialSeconds ?? 300,
        });
        setFeedback({
          severity: 'info',
          text: 'Waiting for the bridge to reconnect within 5 minutes…',
        });
        stopTrialPolling();
        void pollTrial();
      } else {
        setFeedback({ severity: 'success', text: 'Live settings saved.' });
        void loadConfig();
      }
      onChanged?.();
    } catch (err) {
      setFeedback({
        severity: 'error',
        text: `Could not save config: ${errorText(err)}`,
        offerStatus: true,
      });
    } finally {
      setConfigSaving(false);
    }
  };

  const handleSyncBrowserClock = async () => {
    if (adminState.writesDisabled || rtcBusy) return;
    setRtcBusy(true);
    setFeedback(null);
    try {
      const reply = await setBridgeRtc(phone, bridge.id, Math.floor(Date.now() / 1000));
      if (!mountedRef.current) return;
      setRtc(reply);
      setFeedback({ severity: 'success', text: `Bridge clock synced to ${reply.iso}.` });
    } catch (err) {
      if (mountedRef.current)
        setFeedback({
          severity: 'error',
          text: `Could not sync bridge clock: ${errorText(err)}`,
          offerStatus: true,
        });
    } finally {
      if (mountedRef.current) setRtcBusy(false);
    }
  };

  const handleSetManualRtc = async () => {
    if (adminState.writesDisabled || rtcBusy) return;
    const raw = rtcInput.trim();
    if (!raw) return;
    let epoch = NaN;
    if (/^\d+$/.test(raw)) epoch = Number(raw);
    else {
      const parsedMs = Date.parse(raw);
      if (Number.isFinite(parsedMs)) epoch = Math.floor(parsedMs / 1000);
    }
    if (!Number.isInteger(epoch) || epoch <= 0) {
      setFeedback({
        severity: 'error',
        text: 'Enter a valid Unix epoch (seconds) or ISO-8601 date/time.',
      });
      return;
    }
    setRtcBusy(true);
    setFeedback(null);
    try {
      const reply = await setBridgeRtc(phone, bridge.id, epoch);
      if (!mountedRef.current) return;
      setRtc(reply);
      setRtcInput('');
      setFeedback({ severity: 'success', text: `Bridge clock set to ${reply.iso}.` });
    } catch (err) {
      if (mountedRef.current)
        setFeedback({
          severity: 'error',
          text: `Could not set bridge clock: ${errorText(err)}`,
          offerStatus: true,
        });
    } finally {
      if (mountedRef.current) setRtcBusy(false);
    }
  };

  const handleSaveSyslog = async () => {
    if (adminState.writesDisabled || syslogSaving || !syslogHasChanges || syslogHasErrors) return;
    setSyslogSaving(true);
    setFeedback(null);
    try {
      await client.setConfig(syslogDiff);
      if (!mountedRef.current) return;
      setFeedback({ severity: 'success', text: 'Syslog settings applied live (no reboot).' });
      void loadConfig();
      onChanged?.();
    } catch (err) {
      if (mountedRef.current)
        setFeedback({
          severity: 'error',
          text: `Could not save Syslog settings: ${errorText(err)}`,
          offerStatus: true,
        });
    } finally {
      if (mountedRef.current) setSyslogSaving(false);
    }
  };

  const handleApplyLogLevel = async () => {
    if (adminState.writesDisabled || logLevelBusy) return;
    setLogLevelBusy(true);
    setFeedback(null);
    try {
      const reply = await setBridgeLogLevel(
        phone,
        bridge.id,
        logLevelTag.trim() || '*',
        logLevelValue,
      );
      if (!mountedRef.current) return;
      setFeedback({
        severity: 'success',
        text: `Log level for "${reply.tag}" set to ${reply.level}.`,
      });
    } catch (err) {
      if (mountedRef.current)
        setFeedback({
          severity: 'error',
          text: `Could not set log level: ${errorText(err)}`,
          offerStatus: true,
        });
    } finally {
      if (mountedRef.current) setLogLevelBusy(false);
    }
  };

  const handleDownloadCoredump = async () => {
    if (adminState.readsDisabled || coredumpBusy || !coredump?.present) return;
    setCoredumpBusy(true);
    setFeedback(null);
    try {
      const { blob, filename } = await downloadBridgeCoredump(phone, bridge.id);
      triggerBlobDownload(blob, filename);
      if (!mountedRef.current) return;
      setFeedback({ severity: 'success', text: `Downloaded ${filename}.` });
    } catch (err) {
      if (mountedRef.current)
        setFeedback({
          severity: 'error',
          text: `Could not download core dump: ${errorText(err)}`,
          offerStatus: true,
        });
    } finally {
      if (mountedRef.current) setCoredumpBusy(false);
    }
  };

  const handleEraseCoredump = async () => {
    if (adminState.writesDisabled || coredumpBusy || !coredump?.present) return;
    const ok = await confirm({
      title: `Erase stored core dump on "${bridge.name}"?`,
      body: 'This permanently removes the crash core dump from bridge flash.',
      action: 'Erase core dump',
      color: 'red',
    });
    if (!ok) return;
    setCoredumpBusy(true);
    setFeedback(null);
    try {
      await eraseBridgeCoredump(phone, bridge.id);
      if (!mountedRef.current) return;
      setCoredump({ present: false, totalBytes: 0, summary: null });
      setFeedback({ severity: 'success', text: 'Stored core dump erased.' });
    } catch (err) {
      if (mountedRef.current)
        setFeedback({
          severity: 'error',
          text: `Could not erase core dump: ${errorText(err)}`,
          offerStatus: true,
        });
    } finally {
      if (mountedRef.current) setCoredumpBusy(false);
    }
  };

  const copyCredential = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSecret(label);
      setTimeout(() => {
        if (mountedRef.current) setCopiedSecret((cur) => (cur === label ? null : cur));
      }, 2000);
    } catch {
      setFeedback({ severity: 'error', text: 'Could not copy to clipboard.' });
    }
  };

  const handleIssueGrant = async () => {
    if (grantBusy) return;
    setGrantBusy(true);
    setFeedback(null);
    try {
      const reply = await client.issueLocalAuthGrant(grantTtlS);
      if (!mountedRef.current) return;
      setGrantResult(reply);
      setFeedback({
        severity: 'success',
        text: `Issued one-time Security 2 grant (${reply.ttlS}s TTL).`,
      });
    } catch (err) {
      if (mountedRef.current)
        setFeedback({
          severity: 'error',
          text: `Could not issue local sign-in grant: ${errorText(err)}`,
        });
    } finally {
      if (mountedRef.current) setGrantBusy(false);
    }
  };

  const handleRevealBreakGlass = async () => {
    if (breakGlassBusy || effectiveBridge.online) return;
    const ok = await confirm({
      title: `Reveal offline local password for "${bridge.name}"?`,
      body: 'This action is recorded in the bridge audit log and gate history. The password automatically re-rolls the next time the bridge reconnects.',
      action: 'Reveal password',
    });
    if (!ok) return;
    setBreakGlassBusy(true);
    setFeedback(null);
    try {
      const reply = await client.revealLocalUser();
      if (!mountedRef.current) return;
      setBreakGlassResult(reply);
      setFeedback({
        severity: 'warning',
        text: 'Offline break-glass password revealed and audit-logged.',
      });
    } catch (err) {
      if (mountedRef.current)
        setFeedback({
          severity: 'error',
          text: `Could not reveal offline local user: ${errorText(err)}`,
        });
    } finally {
      if (mountedRef.current) setBreakGlassBusy(false);
    }
  };

  const localAuthSupported = (effectiveBridge.features ?? []).includes('local_auth');
  const statusDisplay = useMemo(
    () => (status ? getBridgeStatusDisplayModel(status) : null),
    [status],
  );
  const activeBanner = adminState.readsDisabledReason ?? adminState.writesDisabledReason;

  return (
    <div
      style={{
        paddingTop: 12,
        marginTop: 12,
        borderTop: '1px solid var(--mtrl-sys-color-outline-variant)',
        minWidth: 0,
        maxWidth: '100%',
        overflow: 'hidden',
      }}
    >
      {dialog}
      <Stack gap={16} style={{ minWidth: 0, maxWidth: '100%' }}>
        <Inline
          gap={8}
          align="center"
          justify="space-between"
          style={{ borderBottom: '1px solid var(--mtrl-sys-color-outline-variant)', minWidth: 0 }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              role="tablist"
              aria-label="Bridge administration sections"
              className="dk-tablist"
              onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                const enabledTabs = ADMIN_TAB_ITEMS.filter(
                  (item) => item.value !== 'radio' || Boolean(detectedRadio),
                );
                const idx = enabledTabs.findIndex((item) => item.value === tab);
                if (idx < 0) return;
                const pickTab = (i: number) => {
                  const target = enabledTabs[i];
                  if (target) setTab(target.value);
                };
                if (event.key === 'ArrowRight') {
                  event.preventDefault();
                  pickTab((idx + 1) % enabledTabs.length);
                } else if (event.key === 'ArrowLeft') {
                  event.preventDefault();
                  pickTab((idx - 1 + enabledTabs.length) % enabledTabs.length);
                } else if (event.key === 'Home') {
                  event.preventDefault();
                  pickTab(0);
                } else if (event.key === 'End') {
                  event.preventDefault();
                  pickTab(enabledTabs.length - 1);
                }
              }}
            >
              {ADMIN_TAB_ITEMS.map((item) => {
                const isRadioDisabled = item.value === 'radio' && !detectedRadio;
                const isSelected = tab === item.value && !isRadioDisabled;
                const tabClasses = [
                  'dk-tab',
                  isSelected ? 'dk-tab-active' : '',
                  isRadioDisabled ? 'dk-tab-disabled-error' : '',
                ]
                  .filter(Boolean)
                  .join(' ');
                return (
                  <button
                    key={item.value}
                    id={isRadioDisabled ? radioTipId : undefined}
                    type="button"
                    role="tab"
                    className={tabClasses}
                    aria-selected={isSelected}
                    aria-disabled={isRadioDisabled || undefined}
                    tabIndex={isSelected ? 0 : -1}
                    onClick={() => {
                      if (isRadioDisabled) return;
                      setTab(item.value);
                    }}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            {!detectedRadio && (
              <Tooltip for={radioTipId} text="No detected USB DTU Transceiver" position="top" />
            )}
          </div>
          <Inline gap={4} align="center" style={{ flexShrink: 0 }}>
            {statusLoading && <LoadingIndicator size={16} aria-label="Refreshing bridge status" />}
            <span id={refreshTipId} style={{ display: 'inline-flex' }}>
              <IconButton
                size="s"
                variant="standard"
                icon={ICON_SVG.refresh}
                aria-label="Refresh status"
                disabled={pageDisabled || adminState.readsDisabled || statusLoading}
                onClick={() => {
                  void loadStatus();
                }}
              />
            </span>
            <Tooltip for={refreshTipId} text="Refresh status" position="top" />
            {onClose && (
              <Button size="s" variant="text" onClick={onClose}>
                Close
              </Button>
            )}
          </Inline>
        </Inline>

        {activeBanner && (
          <Alert severity={adminState.offline || adminState.revoked ? 'warning' : 'info'}>
            {activeBanner}
          </Alert>
        )}
        {feedback && (
          <Alert
            severity={feedback.severity}
            action={
              feedback.offerStatus ? (
                <Button
                  size="s"
                  variant="text"
                  disabled={pageDisabled}
                  onClick={() => {
                    setTab('status');
                    void loadStatus();
                  }}
                >
                  Read status
                </Button>
              ) : undefined
            }
          >
            {feedback.text}
          </Alert>
        )}

        {tab === 'status' && (
          <StatusTab
            status={status}
            statusDisplay={statusDisplay}
            writesDisabled={adminState.writesDisabled}
            localAuthSupported={localAuthSupported}
            bridgeOnline={effectiveBridge.online}
            grantTtlS={grantTtlS}
            setGrantTtlS={setGrantTtlS}
            grantBusy={grantBusy}
            grantResult={grantResult}
            onIssueGrant={() => {
              void handleIssueGrant();
            }}
            breakGlassBusy={breakGlassBusy}
            breakGlassResult={breakGlassResult}
            onRevealBreakGlass={() => {
              void handleRevealBreakGlass();
            }}
            copiedSecret={copiedSecret}
            onCopyCredential={(label, text) => {
              void copyCredential(label, text);
            }}
          />
        )}
        {tab === 'logs' && (
          <LogsTab
            logs={logs}
            logsSince={logsSince}
            setLogsSince={setLogsSince}
            logsMax={logsMax}
            setLogsMax={setLogsMax}
            logsLoading={logsLoading}
            readsDisabled={adminState.readsDisabled}
            onRefresh={() => {
              void loadLogs();
            }}
            onLoadNewer={(since) => {
              void loadLogs(since);
            }}
          />
        )}
        {tab === 'network' && (
          <NetworkTab
            trial={trial}
            configLoading={configLoading}
            configDraft={configDraft}
            setConfigDraft={setConfigDraft}
            configErrors={configErrors}
            configSaving={configSaving}
            configHasChanges={configHasChanges}
            configHasErrors={configHasErrors}
            configNeedsRestart={configNeedsRestart}
            useMdnsOverride={useMdnsOverride}
            setUseMdnsOverride={setUseMdnsOverride}
            readsDisabled={adminState.readsDisabled}
            writesDisabled={adminState.writesDisabled}
            hasWifi={adminState.hasWifi}
            bleFeatureSupported={bleFeatureSupported}
            bleActive={Boolean(status?.bleActive)}
            bleBusy={bleBusy}
            onToggleBle={(enabled) => {
              void handleToggleBle(enabled);
            }}
            onSaveConfig={() => {
              void handleSaveConfig();
            }}
            onReloadConfig={() => {
              void loadConfig();
            }}
          />
        )}
        {tab === 'device' && (
          <DeviceTab
            effectiveBridge={effectiveBridge}
            readsDisabled={adminState.readsDisabled}
            writesDisabled={adminState.writesDisabled}
            rtc={rtc}
            rtcLoading={rtcLoading}
            rtcBusy={rtcBusy}
            rtcInput={rtcInput}
            setRtcInput={setRtcInput}
            onRefreshRtc={() => {
              void loadRtc();
            }}
            onSyncBrowserClock={() => {
              void handleSyncBrowserClock();
            }}
            onSetManualRtc={() => {
              void handleSetManualRtc();
            }}
            configLoading={configLoading}
            configDraft={configDraft}
            setConfigDraft={setConfigDraft}
            configErrors={configErrors}
            syslogSaving={syslogSaving}
            syslogHasChanges={syslogHasChanges}
            syslogHasErrors={syslogHasErrors}
            onSaveSyslog={() => {
              void handleSaveSyslog();
            }}
            logLevelTag={logLevelTag}
            setLogLevelTag={setLogLevelTag}
            logLevelValue={logLevelValue}
            setLogLevelValue={setLogLevelValue}
            logLevelBusy={logLevelBusy}
            onApplyLogLevel={() => {
              void handleApplyLogLevel();
            }}
            coredump={coredump}
            coredumpLoading={coredumpLoading}
            coredumpBusy={coredumpBusy}
            onCheckCoredump={() => {
              void loadCoredump();
            }}
            onDownloadCoredump={() => {
              void handleDownloadCoredump();
            }}
            onEraseCoredump={() => {
              void handleEraseCoredump();
            }}
            onRevoke={onRevoke}
            onForget={onForget}
            actionBusy={actionBusy}
            forgetBlocked={forgetBlocked}
            forgetTitle={forgetTitle}
          />
        )}
        {tab === 'radio' && (
          <RadioTab
            detectedRadio={detectedRadio}
            e220Supported={radio.e220Supported}
            effectiveBridge={effectiveBridge}
            readsDisabled={adminState.readsDisabled}
            writesDisabled={adminState.writesDisabled}
            radioDisabled={adminState.radioDisabled}
            recoverDisabled={adminState.recoverDisabled}
            radioDisabledReason={adminState.radioDisabledReason}
            readSupported={adminState.readSupported}
            readRadioDisabledReason={adminState.readRadioDisabledReason}
            e220Config={radio.e220Config}
            e220Draft={radio.e220Draft}
            setE220Draft={radio.setE220Draft}
            e220KeyText={radio.e220KeyText}
            setE220KeyText={radio.setE220KeyText}
            e220Loading={radio.e220Loading}
            e220Saving={radio.e220Saving}
            e220Error={radio.e220Error}
            e220Band={radio.e220Band}
            e220LiveFreqKhz={radio.e220LiveFreqKhz}
            e220Errors={radio.e220Errors}
            hasE220Errors={radio.hasE220Errors}
            e220MatchesPreset={radio.e220MatchesPreset}
            onReadE220={() => {
              void radio.handleReadE220();
            }}
            onApplyDoorkingPreset={radio.handleApplyDoorkingPreset}
            onSaveE220={() => {
              void radio.handleSaveE220();
            }}
            radioInfo={radio.radioInfo}
            radioDraft={radio.radioDraft}
            setRadioDraft={radio.setRadioDraft}
            radioLoading={radio.radioLoading}
            radioBusy={radio.radioBusy}
            radioAck={radio.radioAck}
            setRadioAck={radio.setRadioAck}
            radioDiffCount={radio.radioDiffResult.count}
            radioDiffTooMany={radio.radioDiffResult.tooMany}
            radioRangeErrors={radio.radioRangeErrors}
            radioSubmitAllowed={radio.radioSubmitGate.allowed}
            atText={radio.atText}
            setAtText={radio.setAtText}
            atAck={radio.atAck}
            setAtAck={radio.setAtAck}
            atValid={radio.atValidation.valid}
            atListError={radio.atValidation.listError ?? null}
            atFirstError={radio.atValidation.errors[0] ?? null}
            atValidCount={radio.atValidation.commands.length}
            atSubmitAllowed={radio.atSubmitGate.allowed}
            atResults={radio.atResults}
            onRecoverRadio={() => {
              void radio.handleRecoverRadio();
            }}
            onRefreshRadio={() => {
              void radio.loadRadio();
            }}
            onSaveRadio={() => {
              void radio.handleSaveRadio();
            }}
            onRunAt={() => {
              void radio.handleRunAt();
            }}
          />
        )}
        {tab === 'ota' && (
          <OtaTab
            effectiveBridge={effectiveBridge}
            gatePhone={phone}
            isServerAdmin={isServerAdmin}
            writesDisabled={adminState.writesDisabled}
            otaSupported={ota.otaSupported}
            otaActive={ota.otaActive}
            otaReleases={ota.otaReleases}
            otaReleasesLoading={ota.otaReleasesLoading}
            selectedReleaseId={ota.selectedReleaseId}
            setSelectedReleaseId={ota.setSelectedReleaseId}
            selectedRelease={ota.selectedRelease}
            otaStatus={ota.otaStatus}
            otaBusy={ota.otaBusy}
            ghLatest={ota.ghLatest}
            ghLoading={ota.ghLoading}
            ghImporting={ota.ghImporting}
            ghVariant={ota.ghVariant}
            ghDisplayVersion={ota.ghDisplayVersion}
            ghUpdateAvailable={ota.ghUpdateAvailable}
            uploadVariant={ota.uploadVariant}
            setUploadVariant={ota.setUploadVariant}
            uploadScope={ota.uploadScope}
            setUploadScope={ota.setUploadScope}
            uploadVersion={ota.uploadVersion}
            setUploadVersion={ota.setUploadVersion}
            uploadNotes={ota.uploadNotes}
            setUploadNotes={ota.setUploadNotes}
            uploadFile={ota.uploadFile}
            setUploadFile={ota.setUploadFile}
            uploadBusy={ota.uploadBusy}
            onRefresh={() => {
              void Promise.all([loadOtaData(), loadGithubLatest(true, false)]);
            }}
            onStartOta={() => {
              void ota.handleStartOta();
            }}
            onAbortOta={() => {
              void ota.handleAbortOta();
            }}
            onImportGithubOta={() => {
              void ota.handleImportGithubOta();
            }}
            onUploadOtaRelease={(e) => {
              void ota.handleUploadOtaRelease(e);
            }}
          />
        )}
        {tab === 'audit' && (
          <AuditTab
            auditEvents={auditEvents}
            auditNextBefore={auditNextBefore}
            auditLoading={auditLoading}
            onRefresh={() => {
              void loadAudit();
            }}
            onLoadOlder={(before) => {
              void loadAudit(before);
            }}
          />
        )}
      </Stack>
    </div>
  );
}
