/**
 * @module web/ui/settings/BridgeAdmin
 *
 * Capability-aware Remote Administration panel for a Serial Bridge (`Wave 11`, `Section 7.5.1`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Divider,
  FormControlLabel,
  IconButton,
  LinearProgress,
  Link,
  MenuItem,
  Paper,
  Stack,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import RefreshIcon from '@mui/icons-material/Refresh';
import type {
  BridgeAdminConfig,
  BridgeAdminConfigUpdate,
  BridgeAdminStatus,
  BridgeAtCommandResult,
  BridgeAuditEvent,
  BridgeBoardVariant,
  BridgeConfigTrialStatus,
  BridgeCoredumpSummary,
  BridgeDeviceInfo,
  BridgeE220Config,
  BridgeE220WriteRequest,
  BridgeLocalAuthGrant,
  BridgeLocalUserReveal,
  BridgeLogLevel,
  BridgeLogsPage,
  BridgeOtaRelease,
  BridgeOtaStatus,
  BridgeOtaStatusState,
  BridgeRadioInfo,
  BridgeRadioSettings,
  BridgeRtcInfo,
  GithubBridgeOtaLatest,
  GithubBridgeOtaVariant,
} from '../types.ts';
import {
  bridgeAdminApi,
  downloadBridgeCoredump,
  eraseBridgeCoredump,
  errorText,
  getBridgeCoredumpSummary,
  getBridgeE220Config,
  getBridgeRtc,
  getGithubLatestBridgeOta,
  importGithubBridgeOta,
  listBridgeOtaReleases,
  setBridgeBle,
  setBridgeE220Config,
  setBridgeLogLevel,
  setBridgeRtc,
  uploadBridgeOtaRelease,
} from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { detectUsbRadioKind, formatBoardVariant, formatKeySource } from '../lib/shared.ts';
import { Field } from '../panes/fields.tsx';
import {
  BRIDGE_ADMIN_MESSAGES,
  buildBridgeConfigDiff,
  buildRadioSettingsDiff,
  canSubmitRadioAction,
  computeE220FreqKhz,
  configDiffNeedsRestart,
  E220_AIR_RATE_OPTIONS,
  E220_BAUD_OPTIONS,
  E220_DOORKING_PRESET,
  E220_PACKET_SIZE_OPTIONS,
  E220_PARITY_OPTIONS,
  E220_WOR_CYCLE_OPTIONS,
  evaluateBridgeAdminState,
  getBridgeStatusDisplayModel,
  getE220BandInfo,
  getE220PowerOptions,
  isE220NoReplyError,
  MAX_RADIO_CHANGES,
  RADIO_FIELD_SPECS,
  validateBridgeConfigDraft,
  validateE220Draft,
  validateRadioSettings,
  validateRc9AtCommands,
} from './bridge-admin-helpers.ts';

interface BridgeAdminProps {
  phone: string;
  bridge: BridgeDeviceInfo;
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

export type AdminTab = 'status' | 'logs' | 'network' | 'device' | 'radio' | 'ota' | 'audit';

const TERMINAL_OTA_STATUSES = new Set(['idle', 'none', 'completed', 'succeeded', 'failed', 'aborted', 'cancelled', 'error']);

function formatAuditDetail(detail: BridgeAuditEvent['detail']): string {
  if (detail === null || detail === undefined) return '—';
  if (typeof detail === 'string') return detail || '—';
  try {
    return JSON.stringify(detail);
  } catch {
    return '—';
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.byteLength)));
  }
  return btoa(bin);
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string | undefined> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return undefined;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function formatUptime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function parseSemverTuple(raw: string): [number, number, number] | null {
  const cleaned = raw.trim().replace(/^v/i, '').split(/[-+]/)[0] ?? '';
  if (!cleaned) return null;
  const parts = cleaned.split('.');
  if (parts.length === 0 || parts.length > 3) return null;
  const nums: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < parts.length; i += 1) {
    if (!/^\d+$/.test(parts[i]!)) return null;
    nums[i] = Number.parseInt(parts[i]!, 10);
  }
  return nums;
}

/** Returns true if `latest` is strictly newer than `current` (strips leading `v`, compares numeric `major.minor.patch`). */
export function isNewerVersion(latest: string, current?: string | null): boolean {
  if (!current) return false;
  const a = parseSemverTuple(latest);
  const b = parseSemverTuple(current);
  if (!a || !b) return false;
  if (a[0] !== b[0]) return a[0] > b[0];
  if (a[1] !== b[1]) return a[1] > b[1];
  return a[2] > b[2];
}

const MAX_POLL_ERRORS = 10;
const MAX_OTA_REBOOT_POLLS = 20;

function isPageHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/**
 * Capability-aware Bridge Admin panel for a selected `(gatePhone, bridge)`.
 */
export function BridgeAdmin({
  phone,
  bridge,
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
  const [dialog, confirm] = useConfirm();
  const [tab, setTab] = useState<AdminTab>(initialTab);
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error' | 'info' | 'warning'; text: string; offerStatus?: boolean } | null>(null);

  // Status state
  const [status, setStatus] = useState<BridgeAdminStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);

  // Logs state
  const [logs, setLogs] = useState<BridgeLogsPage | null>(null);
  const [logsSince, setLogsSince] = useState('0');
  const [logsMax, setLogsMax] = useState('2048');
  const [logsLoading, setLogsLoading] = useState(false);

  // Config & 300 s auto-revert trial state
  const [config, setConfig] = useState<BridgeAdminConfig | null>(null);
  const [configDraft, setConfigDraft] = useState<BridgeAdminConfig | null>(null);
  const [configLoading, setConfigLoading] = useState(false);
  const [configSaving, setConfigSaving] = useState(false);
  const [useMdnsOverride, setUseMdnsOverride] = useState(false);
  const [bleBusy, setBleBusy] = useState(false);
  const [trial, setTrial] = useState<BridgeConfigTrialStatus | null>(null);
  const trialTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const trialErrorsRef = useRef(0);
  const mountedRef = useRef(true);
  const attemptedTabsRef = useRef<Set<string>>(new Set());

  // Device Settings (RTC, Syslog, Log Level, Core Dump) state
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

  // Radio & AT state
  const [radioInfo, setRadioInfo] = useState<BridgeRadioInfo | null>(null);
  const [radioDraft, setRadioDraft] = useState<BridgeRadioSettings>({});
  const [radioLoading, setRadioLoading] = useState(false);
  const [radioBusy, setRadioBusy] = useState(false);
  const [radioAck, setRadioAck] = useState(false);
  const [atText, setAtText] = useState('');
  const [atAck, setAtAck] = useState(false);
  const [atResults, setAtResults] = useState<BridgeAtCommandResult[] | null>(null);
  const [restartBusy, setRestartBusy] = useState(false);

  // E220 LoRa Radio Config (DSD TECH SH-L1A) state
  const [e220Config, setE220Config] = useState<BridgeE220Config | null>(null);
  const [e220Draft, setE220Draft] = useState<BridgeE220WriteRequest | null>(null);
  const [e220KeyText, setE220KeyText] = useState('');
  const [e220Loading, setE220Loading] = useState(false);
  const [e220Saving, setE220Saving] = useState(false);
  const [e220Error, setE220Error] = useState<string | null>(null);

  // Local sign-in grant & offline break-glass state (AC-31, AC-32)
  const [grantTtlS, setGrantTtlS] = useState(300);
  const [grantBusy, setGrantBusy] = useState(false);
  const [grantResult, setGrantResult] = useState<BridgeLocalAuthGrant | null>(null);
  const [breakGlassBusy, setBreakGlassBusy] = useState(false);
  const [breakGlassResult, setBreakGlassResult] = useState<BridgeLocalUserReveal | null>(null);
  const [copiedSecret, setCopiedSecret] = useState<string | null>(null);

  // Firmware OTA state (AC-35..AC-37)
  const [otaReleases, setOtaReleases] = useState<BridgeOtaRelease[] | null>(null);
  const [otaReleasesLoading, setOtaReleasesLoading] = useState(false);
  const [selectedReleaseId, setSelectedReleaseId] = useState('');
  const [otaStatus, setOtaStatus] = useState<BridgeOtaStatus | null>(null);
  const [otaBusy, setOtaBusy] = useState(false);
  const [uploadVariant, setUploadVariant] = useState<BridgeBoardVariant>(bridge.boardVariant ?? 'p4-eth');
  const [uploadVersion, setUploadVersion] = useState('');
  const [uploadNotes, setUploadNotes] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [ghLatest, setGhLatest] = useState<GithubBridgeOtaLatest | null>(null);
  const [ghLoading, setGhLoading] = useState(false);
  const [ghImporting, setGhImporting] = useState(false);
  const [waitingForOtaVersion, setWaitingForOtaVersion] = useState<string | null>(null);
  const otaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const otaErrorsRef = useRef(0);
  const otaRebootTargetRef = useRef<string | null>(null);
  const otaRebootPollsRef = useRef(0);

  // Audit log state (AC-38)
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

  const adminState = useMemo(
    () => evaluateBridgeAdminState({ bridge: effectiveBridge, radioInfo, jobRunning }),
    [effectiveBridge, radioInfo, jobRunning],
  );
  const detectedRadio = detectUsbRadioKind(status?.serial);

  const stopTrialPolling = useCallback(() => {
    if (trialTimerRef.current !== null) {
      clearTimeout(trialTimerRef.current);
      trialTimerRef.current = null;
    }
    trialErrorsRef.current = 0;
  }, []);

  const stopOtaPolling = useCallback(() => {
    if (otaTimerRef.current !== null) {
      clearTimeout(otaTimerRef.current);
      otaTimerRef.current = null;
    }
    otaErrorsRef.current = 0;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopTrialPolling();
      stopOtaPolling();
    };
  }, [stopOtaPolling, stopTrialPolling]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (tab === 'radio' && status && !detectedRadio) {
      setTab('status');
    }
  }, [detectedRadio, status, tab]);

  useEffect(() => {
    attemptedTabsRef.current.clear();
    stopTrialPolling();
    stopOtaPolling();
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
    setRadioInfo(null);
    setRadioDraft({});
    setAtResults(null);
    setGrantResult(null);
    setBreakGlassResult(null);
    setOtaReleases(null);
    setSelectedReleaseId('');
    setOtaStatus(null);
    setWaitingForOtaVersion(null);
    setUploadVariant(bridge.boardVariant ?? 'p4-eth');
    setAuditEvents(null);
    setAuditNextBefore(null);
    setFeedback(null);
  }, [bridge.boardVariant, bridge.id, stopOtaPolling, stopTrialPolling]);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const reply = await client.getStatus();
      if (!mountedRef.current) return;
      setStatus(reply);
      onStatusSyncedRef.current?.({
        serialReady: reply.serial.ready,
        firmware: reply.firmware,
      });
    } catch (err) {
      if (!mountedRef.current) return;
      setFeedback({ severity: 'error', text: `Could not load bridge status: ${errorText(err)}` });
    } finally {
      if (mountedRef.current) setStatusLoading(false);
    }
  }, [client]);

  const loadLogs = useCallback(async (sinceOverride?: number) => {
    setLogsLoading(true);
    try {
      const parsedSince = sinceOverride ?? Math.max(0, Number.parseInt(logsSince, 10) || 0);
      const parsedMax = Math.min(2048, Math.max(1, Number.parseInt(logsMax, 10) || 2048));
      const reply = await client.getLogs(parsedSince, parsedMax);
      if (!mountedRef.current) return;
      setLogs(reply);
      setLogsSince(String(parsedSince));
    } catch (err) {
      if (!mountedRef.current) return;
      setFeedback({ severity: 'error', text: `Could not load bridge logs: ${errorText(err)}`, offerStatus: true });
    } finally {
      if (mountedRef.current) setLogsLoading(false);
    }
  }, [client, logsMax, logsSince]);

  const loadConfig = useCallback(async () => {
    setConfigLoading(true);
    try {
      const reply = await client.getConfig();
      if (!mountedRef.current) return;
      setConfig(reply);
      setConfigDraft({ ...reply });
      setUseMdnsOverride(Boolean(reply.mdnsHostname));
    } catch (err) {
      if (!mountedRef.current) return;
      setFeedback({ severity: 'error', text: `Could not load bridge config: ${errorText(err)}`, offerStatus: true });
    } finally {
      if (mountedRef.current) setConfigLoading(false);
    }
  }, [client]);

  const loadRtc = useCallback(async () => {
    setRtcLoading(true);
    try {
      const reply = await getBridgeRtc(phone, bridge.id);
      if (!mountedRef.current) return;
      setRtc(reply);
    } catch (err) {
      if (!mountedRef.current) return;
      setFeedback({ severity: 'error', text: `Could not load bridge RTC: ${errorText(err)}`, offerStatus: true });
    } finally {
      if (mountedRef.current) setRtcLoading(false);
    }
  }, [bridge.id, phone]);

  const loadCoredump = useCallback(async () => {
    setCoredumpLoading(true);
    try {
      const reply = await getBridgeCoredumpSummary(phone, bridge.id);
      if (!mountedRef.current) return;
      setCoredump(reply);
    } catch (err) {
      if (!mountedRef.current) return;
      setFeedback({ severity: 'error', text: `Could not check bridge core dump: ${errorText(err)}`, offerStatus: true });
    } finally {
      if (mountedRef.current) setCoredumpLoading(false);
    }
  }, [bridge.id, phone]);

  const loadRadio = useCallback(async () => {
    setRadioLoading(true);
    try {
      const reply = await client.getRadio();
      if (!mountedRef.current) return;
      setRadioInfo(reply);
      setRadioDraft({ ...(reply.live ?? reply.cached ?? {}) });
    } catch (err) {
      if (!mountedRef.current) return;
      setFeedback({ severity: 'error', text: `Could not load radio settings: ${errorText(err)}`, offerStatus: true });
    } finally {
      if (mountedRef.current) setRadioLoading(false);
    }
  }, [client]);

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
          setFeedback({ severity: 'success', text: 'New network/server settings committed after bridge reconnect.' });
          onChangedRef.current?.();
          void loadStatus();
          void loadConfig();
        } else if (next.status === 'reverted' || next.status === 'timed_out') {
          setFeedback({ severity: 'warning', text: 'Bridge did not confirm within 5 minutes and reverted to the previous settings.' });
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
        setFeedback({ severity: 'error', text: `Stopped polling config trial after ${MAX_POLL_ERRORS} consecutive errors: ${errorText(err)}`, offerStatus: true });
        return;
      }
      // Bridge may still be restarting; retry until terminal state or error cap.
    }
    if (mountedRef.current) {
      trialTimerRef.current = setTimeout(() => {
        void pollTrial();
      }, 3000);
    }
  }, [client, loadConfig, loadStatus, stopTrialPolling]);

  const loadAudit = useCallback(async (before?: number | null) => {
    setAuditLoading(true);
    try {
      const reply = await client.getAudit(50, before);
      if (!mountedRef.current) return;
      setAuditEvents((prev) => (before !== undefined && before !== null && prev ? [...prev, ...reply.entries] : reply.entries));
      setAuditNextBefore(reply.nextBefore);
    } catch (err) {
      if (!mountedRef.current) return;
      setFeedback({ severity: 'error', text: `Could not load bridge audit log: ${errorText(err)}` });
    } finally {
      if (mountedRef.current) setAuditLoading(false);
    }
  }, [client]);

  const loadOtaData = useCallback(async (preferredReleaseId?: string | null) => {
    setOtaReleasesLoading(true);
    try {
      const [relReply, statusReply] = await Promise.all([
        listBridgeOtaReleases(effectiveBridge.boardVariant),
        client.getOtaStatus().catch(() => ({ ota: null })),
      ]);
      if (!mountedRef.current) return;
      setOtaReleases(relReply.releases);
      setOtaStatus(statusReply.ota);
      if (relReply.releases.length > 0) {
        setSelectedReleaseId((prev) => {
          if (preferredReleaseId && relReply.releases.some((r) => r.id === preferredReleaseId)) {
            return preferredReleaseId;
          }
          if (prev && relReply.releases.some((r) => r.id === prev)) return prev;
          return relReply.releases[0]!.id;
        });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setFeedback({ severity: 'error', text: `Could not load OTA releases: ${errorText(err)}` });
    } finally {
      if (mountedRef.current) setOtaReleasesLoading(false);
    }
  }, [client, effectiveBridge.boardVariant]);

  const loadGithubLatest = useCallback(async (refresh = false, silent = false) => {
    setGhLoading(true);
    try {
      const reply = await getGithubLatestBridgeOta(refresh);
      if (!mountedRef.current) return;
      setGhLatest(reply);
    } catch (err) {
      if (!mountedRef.current || silent) return;
      setFeedback({ severity: 'error', text: `Could not check GitHub releases: ${errorText(err)}` });
    } finally {
      if (mountedRef.current) setGhLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGithubLatest(false, true);
  }, [loadGithubLatest]);

  const pollOtaStatus = useCallback(async () => {
    if (!mountedRef.current) return;
    if (isPageHidden()) {
      otaTimerRef.current = setTimeout(() => {
        void pollOtaStatus();
      }, 2000);
      return;
    }
    try {
      const reply = await client.getOtaStatus();
      if (!mountedRef.current) return;
      otaErrorsRef.current = 0;
      setOtaStatus(reply.ota);
      if (reply.ota && !TERMINAL_OTA_STATUSES.has(reply.ota.state)) {
        otaTimerRef.current = setTimeout(() => {
          void pollOtaStatus();
        }, 2000);
      } else {
        stopOtaPolling();
        if (reply.ota?.state === 'succeeded') {
          const targetVer = (reply.ota.version ?? '').replace(/^v/i, '');
          const currentVer = (bridge.firmware ?? '').replace(/^v/i, '');
          onChangedRef.current?.();
          if (targetVer && currentVer !== targetVer) {
            setWaitingForOtaVersion(targetVer);
            setFeedback({ severity: 'info', text: `Firmware v${targetVer} flashed — waiting for bridge to reboot and reconnect…` });
          } else {
            setFeedback({ severity: 'success', text: `Firmware ${reply.ota.version ?? ''} installed.`.trim() });
            void loadStatus();
          }
        } else if (reply.ota?.state === 'failed') {
          setFeedback({ severity: 'error', text: `OTA failed: ${reply.ota.error || 'unknown error'}` });
        } else if (reply.ota?.state === 'aborted') {
          setFeedback({ severity: 'warning', text: 'Bridge firmware update was aborted.' });
        }
      }
    } catch (err) {
      if (!mountedRef.current) return;
      otaErrorsRef.current += 1;
      if (otaErrorsRef.current >= MAX_POLL_ERRORS) {
        stopOtaPolling();
        setFeedback({ severity: 'error', text: `Stopped polling OTA status after ${MAX_POLL_ERRORS} consecutive errors: ${errorText(err)}`, offerStatus: true });
        return;
      }
      otaTimerRef.current = setTimeout(() => {
        void pollOtaStatus();
      }, 3000);
    }
  }, [bridge.firmware, client, loadStatus, stopOtaPolling]);

  useEffect(() => {
    if (!waitingForOtaVersion) {
      otaRebootTargetRef.current = null;
      otaRebootPollsRef.current = 0;
      return;
    }
    if (otaRebootTargetRef.current !== waitingForOtaVersion) {
      otaRebootTargetRef.current = waitingForOtaVersion;
      otaRebootPollsRef.current = 0;
    }
    const currentVer = (bridge.firmware ?? '').replace(/^v/i, '');
    if (bridge.online && currentVer === waitingForOtaVersion) {
      setWaitingForOtaVersion(null);
      setFeedback({ severity: 'success', text: `Firmware v${waitingForOtaVersion} installed and online.` });
      void loadStatus();
      return;
    }
    const id = setInterval(() => {
      if (isPageHidden()) return;
      otaRebootPollsRef.current += 1;
      onChangedRef.current?.();
      if (otaRebootPollsRef.current >= MAX_OTA_REBOOT_POLLS) {
        clearInterval(id);
        setWaitingForOtaVersion(null);
        setFeedback({
          severity: 'warning',
          text: `Bridge has not reconnected with v${waitingForOtaVersion} yet — refresh status to check.`,
        });
      }
    }, 2000);
    return () => clearInterval(id);
  }, [waitingForOtaVersion, bridge.firmware, bridge.online, loadStatus]);

  const startOtaPolling = useCallback(() => {
    stopOtaPolling();
    void pollOtaStatus();
  }, [pollOtaStatus, stopOtaPolling]);

  const startTrialPolling = useCallback(() => {
    stopTrialPolling();
    void pollTrial();
  }, [pollTrial, stopTrialPolling]);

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
        (effectiveBridge.features ?? []).includes('ble')
        && (effectiveBridge.features ?? []).includes('device_admin')
        && !status
        && !statusLoading;
      void (async () => {
        if (!config && !configLoading) await loadConfig();
        if (needsBleStatus) await loadStatus();
      })();
    } else if (tab === 'device') {
      attemptedTabsRef.current.add(attemptKey);
      const hasDeviceAdmin = (effectiveBridge.features ?? []).includes('device_admin');
      void (async () => {
        if (!config && !configLoading) await loadConfig();
        if (hasDeviceAdmin && !rtc && !rtcLoading) await loadRtc();
        if (hasDeviceAdmin && !coredump && !coredumpLoading) await loadCoredump();
      })();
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

  const handleRestart = async () => {
    if (adminState.restartDisabled || restartBusy) return;
    const ok = await confirm({
      title: `Restart "${bridge.name}"?`,
      body: 'The bridge restarts. A running pull or send is not possible meanwhile.',
      action: 'Restart bridge',
      color: 'red',
    });
    if (!ok) return;
    setRestartBusy(true);
    setFeedback(null);
    try {
      await client.restart();
      setFeedback({ severity: 'info', text: 'Bridge is restarting…' });
      onChanged?.();
    } catch (err) {
      setFeedback({ severity: 'error', text: `Restart failed: ${errorText(err)}`, offerStatus: true });
    } finally {
      setRestartBusy(false);
    }
  };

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
    if (configDraft.syslogEnabled !== undefined && configDraft.syslogEnabled !== config.syslogEnabled) {
      d.syslogEnabled = configDraft.syslogEnabled;
    }
    if (configDraft.syslogHost !== undefined) {
      const nextHost = configDraft.syslogHost.trim();
      const curHost = (config.syslogHost ?? '').trim();
      if (nextHost !== curHost) d.syslogHost = nextHost;
    }
    if (configDraft.syslogPort !== undefined && configDraft.syslogPort !== config.syslogPort) {
      d.syslogPort = configDraft.syslogPort;
    }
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
      if (mountedRef.current) {
        setFeedback({ severity: 'error', text: `Could not toggle BLE: ${errorText(err)}`, offerStatus: true });
      }
    } finally {
      if (mountedRef.current) setBleBusy(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!configDraft || adminState.writesDisabled || configSaving || !configHasChanges || configHasErrors) return;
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
        setTrial({ status: 'pending', trialSeconds: reply.trialSeconds ?? 300, remainingS: reply.trialSeconds ?? 300 });
        setFeedback({ severity: 'info', text: 'Waiting for the bridge to reconnect within 5 minutes…' });
        startTrialPolling();
      } else {
        setFeedback({ severity: 'success', text: 'Live settings saved.' });
        void loadConfig();
      }
      onChanged?.();
    } catch (err) {
      setFeedback({ severity: 'error', text: `Could not save config: ${errorText(err)}`, offerStatus: true });
    } finally {
      setConfigSaving(false);
    }
  };

  const handleSyncBrowserClock = async () => {
    if (adminState.writesDisabled || rtcBusy) return;
    setRtcBusy(true);
    setFeedback(null);
    try {
      const epoch = Math.floor(Date.now() / 1000);
      const reply = await setBridgeRtc(phone, bridge.id, epoch);
      if (!mountedRef.current) return;
      setRtc(reply);
      setFeedback({ severity: 'success', text: `Bridge clock synced to ${reply.iso}.` });
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({ severity: 'error', text: `Could not sync bridge clock: ${errorText(err)}`, offerStatus: true });
      }
    } finally {
      if (mountedRef.current) setRtcBusy(false);
    }
  };

  const handleSetManualRtc = async () => {
    if (adminState.writesDisabled || rtcBusy) return;
    const raw = rtcInput.trim();
    if (!raw) return;
    let epoch = NaN;
    if (/^\d+$/.test(raw)) {
      epoch = Number(raw);
    } else {
      const parsedMs = Date.parse(raw);
      if (Number.isFinite(parsedMs)) {
        epoch = Math.floor(parsedMs / 1000);
      }
    }
    if (!Number.isInteger(epoch) || epoch <= 0) {
      setFeedback({ severity: 'error', text: 'Enter a valid Unix epoch (seconds) or ISO-8601 date/time.' });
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
      if (mountedRef.current) {
        setFeedback({ severity: 'error', text: `Could not set bridge clock: ${errorText(err)}`, offerStatus: true });
      }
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
      if (mountedRef.current) {
        setFeedback({ severity: 'error', text: `Could not save Syslog settings: ${errorText(err)}`, offerStatus: true });
      }
    } finally {
      if (mountedRef.current) setSyslogSaving(false);
    }
  };

  const handleApplyLogLevel = async () => {
    if (adminState.writesDisabled || logLevelBusy) return;
    const tag = logLevelTag.trim() || '*';
    setLogLevelBusy(true);
    setFeedback(null);
    try {
      const reply = await setBridgeLogLevel(phone, bridge.id, tag, logLevelValue);
      if (!mountedRef.current) return;
      setFeedback({ severity: 'success', text: `Log level for "${reply.tag}" set to ${reply.level}.` });
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({ severity: 'error', text: `Could not set log level: ${errorText(err)}`, offerStatus: true });
      }
    } finally {
      if (mountedRef.current) setLogLevelBusy(false);
    }
  };

  const handleDownloadCoredump = async () => {
    if (adminState.readsDisabled || coredumpBusy || !coredump?.present) return;
    setCoredumpBusy(true);
    setFeedback(null);
    try {
      await downloadBridgeCoredump(phone, bridge.id);
      if (!mountedRef.current) return;
      setFeedback({ severity: 'success', text: `Downloaded coredump-${bridge.id}.elf.` });
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({ severity: 'error', text: `Could not download core dump: ${errorText(err)}`, offerStatus: true });
      }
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
      if (mountedRef.current) {
        setFeedback({ severity: 'error', text: `Could not erase core dump: ${errorText(err)}`, offerStatus: true });
      }
    } finally {
      if (mountedRef.current) setCoredumpBusy(false);
    }
  };

  const radioDiffResult = useMemo(
    () => buildRadioSettingsDiff(radioInfo?.live ?? radioInfo?.cached, radioDraft),
    [radioDraft, radioInfo?.cached, radioInfo?.live],
  );
  const radioRangeErrors = useMemo(
    () => validateRadioSettings(radioDiffResult.diff),
    [radioDiffResult.diff],
  );
  const radioSubmitGate = useMemo(
    () =>
      canSubmitRadioAction({
        disabled: adminState.radioDisabled || radioBusy,
        acknowledgeFarUnit: radioAck,
        hasPayload: radioDiffResult.count > 0 && !radioDiffResult.tooMany,
        hasErrors: Object.keys(radioRangeErrors).length > 0,
      }),
    [adminState.radioDisabled, radioAck, radioBusy, radioDiffResult.count, radioDiffResult.tooMany, radioRangeErrors],
  );

  const handleSaveRadio = async () => {
    if (!radioSubmitGate.allowed) return;
    const ok = await confirm({
      title: 'Apply radio settings to bridge stick?',
      body: 'This changes only the stick at the bridge. The radio unit at the gate must be set to the same values on site, or the gate cannot be reached until someone visits it.',
      action: 'Apply radio settings',
    });
    if (!ok) return;
    setRadioBusy(true);
    setFeedback(null);
    try {
      const reply = await client.setRadio({ ...radioDiffResult.diff, farUnitAcknowledged: true });
      setAtResults(reply.results);
      void loadRadio();
      setFeedback({ severity: 'success', text: 'Radio settings applied to bridge stick.' });
      onChanged?.();
    } catch (err) {
      setFeedback({ severity: 'error', text: `Radio update failed: ${errorText(err)}`, offerStatus: true });
    } finally {
      setRadioBusy(false);
    }
  };

  const atValidation = useMemo(
    () => validateRc9AtCommands(atText.split(/\r?\n/)),
    [atText],
  );
  const atSubmitGate = useMemo(
    () =>
      canSubmitRadioAction({
        disabled: adminState.radioDisabled || radioBusy,
        acknowledgeFarUnit: atAck,
        hasPayload: atValidation.commands.length > 0,
        hasErrors: !atValidation.valid,
      }),
    [adminState.radioDisabled, atAck, atValidation.commands.length, atValidation.valid, radioBusy],
  );

  const handleRunAt = async () => {
    if (!atSubmitGate.allowed) return;
    const ok = await confirm({
      title: 'Send AT commands to bridge radio stick?',
      body: 'This changes only the stick at the bridge. The radio unit at the gate must be set to the same values on site, or the gate cannot be reached until someone visits it.',
      action: 'Send AT commands',
    });
    if (!ok) return;
    setRadioBusy(true);
    setFeedback(null);
    try {
      const reply = await client.runRadioAt({ commands: atValidation.commands, farUnitAcknowledged: true });
      setAtResults(reply.results ?? []);
      setFeedback({ severity: 'success', text: 'AT commands completed.' });
      onChanged?.();
    } catch (err) {
      setFeedback({ severity: 'error', text: `AT command failed: ${errorText(err)}`, offerStatus: true });
    } finally {
      setRadioBusy(false);
    }
  };

  const handleRecoverRadio = async () => {
    if (adminState.recoverDisabled || radioBusy) return;
    const ok = await confirm({
      title: 'Recover radio from command mode?',
      body: 'Sends an exit sequence to return the USB LoRa stick to normal stream operation.',
      action: 'Recover radio',
    });
    if (!ok) return;
    setRadioBusy(true);
    setFeedback(null);
    try {
      const reply = await client.recoverRadio();
      setFeedback({
        severity: reply.exitConfirmed ? 'success' : 'warning',
        text: reply.exitConfirmed
          ? 'Radio back in normal operation.'
          : 'The radio did not confirm. Power-cycle the bridge (unplug its network cable) if the gate stays unreachable.',
      });
      void loadStatus();
      void loadRadio();
      onChanged?.();
    } catch (err) {
      setFeedback({ severity: 'error', text: `Radio recovery failed: ${errorText(err)}`, offerStatus: true });
    } finally {
      setRadioBusy(false);
    }
  };

  const e220Supported = (effectiveBridge.features ?? []).includes('e220_config');
  const e220Band = useMemo(
    () => (e220Config ? getE220BandInfo(e220Config.bandCode, e220Config.freqKhz) : null),
    [e220Config],
  );
  const e220LiveFreqKhz = useMemo(
    () => (e220Config && e220Draft ? computeE220FreqKhz(e220Config, e220Draft.channel) : null),
    [e220Config, e220Draft],
  );
  const e220Errors = useMemo(
    () => (e220Draft && e220Band ? validateE220Draft(e220Draft, e220Band.maxChannel, e220KeyText) : {}),
    [e220Band, e220Draft, e220KeyText],
  );
  const hasE220Errors = Object.keys(e220Errors).length > 0;

  const toE220Draft = (cfg: BridgeE220Config): BridgeE220WriteRequest => ({
    address: cfg.address,
    baudIdx: cfg.baudIdx,
    parityIdx: cfg.parityIdx,
    airRateIdx: cfg.airRateIdx,
    packetSizeIdx: cfg.packetSizeIdx,
    channelRssi: cfg.channelRssi,
    powerIdx: cfg.powerIdx,
    channel: cfg.channel,
    rssiByte: cfg.rssiByte,
    fixedMode: cfg.fixedMode,
    lbt: cfg.lbt,
    worTx: cfg.worTx,
    worCycleIdx: cfg.worCycleIdx,
  });

  const e220MatchesPreset = Boolean(
    e220Draft
    && e220Draft.baudIdx === E220_DOORKING_PRESET.baudIdx
    && e220Draft.parityIdx === E220_DOORKING_PRESET.parityIdx
    && e220Draft.airRateIdx === E220_DOORKING_PRESET.airRateIdx
    && e220Draft.packetSizeIdx === E220_DOORKING_PRESET.packetSizeIdx
    && e220Draft.powerIdx === E220_DOORKING_PRESET.powerIdx
    && e220Draft.rssiByte === E220_DOORKING_PRESET.rssiByte
    && e220Draft.fixedMode === E220_DOORKING_PRESET.fixedMode
    && e220Draft.channelRssi === E220_DOORKING_PRESET.channelRssi,
  );

  const handleReadE220 = async () => {
    if (adminState.readsDisabled || e220Loading || e220Saving) return;
    setE220Loading(true);
    setE220Error(null);
    setFeedback(null);
    try {
      const cfg = await getBridgeE220Config(phone, bridge.id);
      if (!mountedRef.current) return;
      setE220Config(cfg);
      setE220Draft(toE220Draft(cfg));
      setE220KeyText('');
    } catch (err) {
      if (!mountedRef.current) return;
      if (isE220NoReplyError(err)) {
        setE220Error(
          'No reply from E220 radio (e220_no_reply). Check that the SH-L1A slide switch is flipped to Config and the stick is plugged into the bridge.',
        );
      } else {
        setE220Error(`Could not read E220 radio: ${errorText(err)}`);
      }
    } finally {
      if (mountedRef.current) setE220Loading(false);
    }
  };

  const handleApplyDoorkingPreset = () => {
    if (!e220Draft) return;
    setE220Draft({
      ...e220Draft,
      ...E220_DOORKING_PRESET,
    });
  };

  const handleSaveE220 = async () => {
    if (adminState.writesDisabled || e220Loading || e220Saving || !e220Draft || hasE220Errors) return;
    setE220Saving(true);
    setE220Error(null);
    setFeedback(null);
    const trimmedKey = e220KeyText.trim();
    const payload: BridgeE220WriteRequest = trimmedKey !== ''
      ? { ...e220Draft, key: Number(trimmedKey) }
      : { ...e220Draft };
    try {
      const saved = await setBridgeE220Config(phone, bridge.id, payload);
      if (!mountedRef.current) return;
      if (saved && typeof saved.address === 'number') {
        setE220Config(saved);
        setE220Draft(toE220Draft(saved));
      } else if (e220Config) {
        setE220Config({
          ...e220Config,
          ...e220Draft,
          keySet: trimmedKey !== '' ? Number(trimmedKey) !== 0 : e220Config.keySet,
          freqKhz: e220LiveFreqKhz ?? e220Config.freqKhz,
        });
      }
      setE220KeyText('');
      setFeedback({
        severity: 'success',
        text: 'Saved E220 radio configuration. Flip the SH-L1A slide switch back to Data.',
      });
      onChanged?.();
    } catch (err) {
      if (!mountedRef.current) return;
      if (isE220NoReplyError(err)) {
        setE220Error(
          'No reply from E220 radio (e220_no_reply). Check that the SH-L1A slide switch is still in Config mode.',
        );
      } else {
        setE220Error(`Could not save E220 radio: ${errorText(err)}`);
      }
    } finally {
      if (mountedRef.current) setE220Saving(false);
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
      setFeedback({ severity: 'success', text: `Issued one-time Security 2 grant (${reply.ttlS}s TTL).` });
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({ severity: 'error', text: `Could not issue local sign-in grant: ${errorText(err)}` });
      }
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
      setFeedback({ severity: 'warning', text: 'Offline break-glass password revealed and audit-logged.' });
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({ severity: 'error', text: `Could not reveal offline local user: ${errorText(err)}` });
      }
    } finally {
      if (mountedRef.current) setBreakGlassBusy(false);
    }
  };

  const handleStartOta = async () => {
    const release = otaReleases?.find((r) => r.id === selectedReleaseId);
    if (!release || otaBusy) return;
    const ok = await confirm({
      title: `Install firmware ${release.version} on "${bridge.name}"?`,
      body: `Board variant: ${formatBoardVariant(release.boardVariant)}. The bridge downloads, verifies, and reboots; it rolls back automatically if it fails to reconnect.`,
      action: 'Install update',
    });
    if (!ok) return;
    setOtaBusy(true);
    setFeedback(null);
    try {
      const reply = await client.startOta(release.id);
      if (!mountedRef.current) return;
      setOtaStatus({
        deviceId: bridge.id,
        state: (reply.status as BridgeOtaStatusState) || 'starting',
        releaseId: reply.releaseId,
        boardVariant: reply.boardVariant,
        version: reply.version,
        bytes: 0,
        total: release.sizeBytes,
        percent: 0,
        error: null,
        restarting: false,
        updatedAt: new Date().toISOString(),
      });
      setFeedback({ severity: 'info', text: `Started OTA update to ${reply.version}…` });
      startOtaPolling();
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({ severity: 'error', text: `Could not start OTA update: ${errorText(err)}` });
      }
    } finally {
      if (mountedRef.current) setOtaBusy(false);
    }
  };

  const handleAbortOta = async () => {
    if (otaBusy) return;
    setOtaBusy(true);
    setFeedback(null);
    try {
      await client.abortOta();
      if (!mountedRef.current) return;
      setFeedback({ severity: 'warning', text: 'OTA abort requested.' });
      void pollOtaStatus();
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({ severity: 'error', text: `Could not abort OTA: ${errorText(err)}` });
      }
    } finally {
      if (mountedRef.current) setOtaBusy(false);
    }
  };

  const handleUploadOtaRelease = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!uploadFile || !uploadVersion.trim() || uploadBusy) return;
    if (uploadFile.size > 4 * 1024 * 1024) {
      setFeedback({ severity: 'error', text: 'Firmware image must be 4 MiB or smaller.' });
      return;
    }
    setUploadBusy(true);
    setFeedback(null);
    try {
      const buf = new Uint8Array(await uploadFile.arrayBuffer());
      const sha256 = await computeSha256Hex(buf);
      const binaryBase64 = bytesToBase64(buf);
      const reply = await uploadBridgeOtaRelease({
        version: uploadVersion.trim(),
        boardVariant: uploadVariant,
        binaryBase64,
        sha256,
        notes: uploadNotes.trim() || undefined,
      });
      if (!mountedRef.current) return;
      setUploadVersion('');
      setUploadNotes('');
      setUploadFile(null);
      setFeedback({
        severity: 'success',
        text: `Uploaded ${reply.release.version} (${formatBoardVariant(reply.release.boardVariant)}).`,
      });
      void loadOtaData();
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({ severity: 'error', text: `Release upload failed: ${errorText(err)}` });
      }
    } finally {
      if (mountedRef.current) setUploadBusy(false);
    }
  };

  const handleImportGithubOta = async () => {
    if (!ghLatest || !effectiveBridge.boardVariant || ghImporting) return;
    setGhImporting(true);
    setFeedback(null);
    try {
      const reply = await importGithubBridgeOta({
        tag: ghLatest.tag,
        boardVariant: effectiveBridge.boardVariant,
      });
      if (!mountedRef.current) return;
      const targetRelease =
        reply.imported.find((r) => r.boardVariant === effectiveBridge.boardVariant)
        ?? reply.skipped.find((r) => r.boardVariant === effectiveBridge.boardVariant)
        ?? reply.imported[0]
        ?? reply.skipped[0]
        ?? null;
      const versionLabel = (targetRelease?.version ?? ghLatest.version).replace(/^v/i, '');
      setFeedback({
        severity: 'success',
        text: `Pulled firmware v${versionLabel} from GitHub onto the server.`,
      });
      await Promise.all([
        loadOtaData(targetRelease?.id ?? null),
        loadGithubLatest(true, true),
      ]);
      if (mountedRef.current && targetRelease?.id) {
        setSelectedReleaseId(targetRelease.id);
      }
    } catch (err) {
      if (mountedRef.current) {
        setFeedback({ severity: 'error', text: `Could not pull release from GitHub: ${errorText(err)}` });
      }
    } finally {
      if (mountedRef.current) setGhImporting(false);
    }
  };

  const localAuthSupported = (effectiveBridge.features ?? []).includes('local_auth');
  const otaSupported = (effectiveBridge.features ?? []).includes('ota');
  const otaActive = Boolean(otaStatus && !TERMINAL_OTA_STATUSES.has(otaStatus.state));
  const selectedRelease = otaReleases?.find((r) => r.id === selectedReleaseId) ?? null;

  const ghVariant = useMemo(() => {
    const list = Array.isArray(ghLatest?.variants)
      ? ghLatest.variants
      : ghLatest?.variants && typeof ghLatest.variants === 'object'
        ? Object.values(ghLatest.variants as Record<string, GithubBridgeOtaVariant>)
        : [];
    return list.find((v) => v.boardVariant === effectiveBridge.boardVariant) ?? null;
  }, [ghLatest, effectiveBridge.boardVariant]);
  const ghDisplayVersion = (ghVariant?.version ?? ghLatest?.version ?? '').replace(/^v/i, '');
  const ghUpdateAvailable = Boolean(
    ghLatest && ghVariant && ghDisplayVersion && isNewerVersion(ghDisplayVersion, effectiveBridge.firmware),
  );

  useEffect(() => {
    if (
      tab === 'ota'
      && ghUpdateAvailable
      && ghVariant?.alreadyImported
      && ghVariant.releaseId
      && otaReleases?.some((r) => r.id === ghVariant.releaseId)
    ) {
      setSelectedReleaseId((prev) => prev || ghVariant.releaseId!);
    }
  }, [tab, ghUpdateAvailable, ghVariant, otaReleases]);

  const statusDisplay = useMemo(
    () => (status ? getBridgeStatusDisplayModel(status) : null),
    [status],
  );

  const activeBanner = adminState.readsDisabledReason ?? adminState.writesDisabledReason;

  return (
    <Paper
      elevation={0}
      sx={{
        p: { xs: 1.5, sm: 2 },
        mt: 1,
        borderRadius: 2,
        bgcolor: 'var(--md-stack-2)',
        minWidth: 0,
        maxWidth: '100%',
        overflow: 'hidden',
      }}
    >
      {dialog}
      <Stack spacing={2} sx={{ minWidth: 0, maxWidth: '100%' }}>
        <Stack
          direction="row"
          spacing={1}
          sx={{
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: 1,
            borderColor: 'divider',
            minWidth: 0,
          }}
        >
          <Tabs
            value={tab}
            onChange={(_e, next: AdminTab) => {
              if (next === 'radio' && !detectedRadio) return;
              setTab(next);
            }}
            variant="scrollable"
            scrollButtons="auto"
            allowScrollButtonsMobile
            sx={{ flex: 1, minWidth: 0 }}
          >
            <Tab value="status" label="Status" />
            <Tab value="logs" label="Logs" />
            <Tab value="network" label="Network & server" />
            <Tab value="device" label="Device Settings" />
            <Tab
              value="radio"
              disabled={!detectedRadio}
              aria-disabled={!detectedRadio || undefined}
              onClick={
                !detectedRadio
                  ? (e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }
                  : undefined
              }
              label={
                !detectedRadio ? (
                  <Tooltip title="No detected USB DTU Transceiver">
                    <Box
                      component="span"
                      sx={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        color: 'error.main',
                        pointerEvents: 'auto',
                        cursor: 'not-allowed',
                      }}
                    >
                      Radio &amp; AT
                    </Box>
                  </Tooltip>
                ) : (
                  'Radio & AT'
                )
              }
              sx={
                !detectedRadio
                  ? {
                      '&.Mui-disabled': {
                        color: 'error.main',
                        opacity: 0.9,
                        pointerEvents: 'auto',
                        cursor: 'not-allowed',
                      },
                    }
                  : undefined
              }
            />
            <Tab value="ota" label="Firmware OTA" />
            <Tab value="audit" label="Audit" />
          </Tabs>
          <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', flexShrink: 0 }}>
            <Tooltip title="Refresh status">
              <span>
                <IconButton
                  size="small"
                  aria-label="Refresh status"
                  disabled={adminState.readsDisabled || statusLoading}
                  onClick={() => { void loadStatus(); }}
                >
                  {statusLoading ? <CircularProgress size={16} /> : <RefreshIcon fontSize="small" />}
                </IconButton>
              </span>
            </Tooltip>
            {onClose && (
              <Button size="small" variant="text" onClick={onClose}>
                Close
              </Button>
            )}
          </Stack>
        </Stack>

        {activeBanner && (
          <Alert severity={adminState.offline || adminState.revoked ? 'warning' : 'info'}>
            {activeBanner}
          </Alert>
        )}

        {feedback && (
          <Alert
            severity={feedback.severity}
            action={feedback.offerStatus ? (
              <Button color="inherit" size="small" onClick={() => { setTab('status'); void loadStatus(); }}>
                Read status
              </Button>
            ) : undefined}
          >
            {feedback.text}
          </Alert>
        )}

        {tab === 'status' && (
          <Stack spacing={1.5}>
            {status && statusDisplay && (
              <Stack spacing={1.5}>
                {status.crash && (
                  <Alert severity="warning">
                    The bridge restarted after a crash in {status.crash.task} ({status.crash.pc}).
                  </Alert>
                )}
                <Box sx={{ width: '100%', overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
                  <Table size="small">
                    <TableBody>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 600 }}>Firmware / IDF</TableCell>
                        <TableCell sx={{ overflowWrap: 'anywhere' }}>{status.firmware} · {status.idf}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 600 }}>Uptime / Reset reason</TableCell>
                        <TableCell sx={{ overflowWrap: 'anywhere' }}>{formatUptime(status.uptimeS)} · {status.resetReason}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 600 }}>Network</TableCell>
                        <TableCell sx={{ overflowWrap: 'anywhere' }}>
                          Link: {status.network.link} · Ethernet: {status.network.ethLinkUp ? 'up' : 'down'} · IPv4 ({status.network.ipv4Mode}): {status.network.ipv4 || '—'} · GW: {status.network.gateway || '—'} · DNS: {status.network.dns || '—'}
                        </TableCell>
                      </TableRow>
                      {statusDisplay.showWifi && (
                        <TableRow>
                          <TableCell sx={{ fontWeight: 600 }}>Wi-Fi</TableCell>
                          <TableCell sx={{ overflowWrap: 'anywhere' }}>
                            SSID: {statusDisplay.wifiSsid || '—'} · RSSI: {statusDisplay.wifiRssi !== null ? `${statusDisplay.wifiRssi} dBm` : '—'}
                          </TableCell>
                        </TableRow>
                      )}
                      <TableRow>
                        <TableCell sx={{ fontWeight: 600 }}>Server</TableCell>
                        <TableCell sx={{ overflowWrap: 'anywhere' }}>{status.server.url || '—'} ({status.server.state || '—'})</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 600 }}>USB Serial</TableCell>
                        <TableCell sx={{ overflowWrap: 'anywhere' }}>
                          {status.serial.ready ? 'Ready' : 'Not ready'} · {status.serial.baud} baud · USB {status.serial.usbVid ?? '—'}:{status.serial.usbPid ?? '—'} · RX {formatBytes(status.serial.rxBytes)} / TX {formatBytes(status.serial.txBytes)} / Dropped {status.serial.dropped}
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 600 }}>Radio</TableCell>
                        <TableCell sx={{ overflowWrap: 'anywhere' }}>
                          State: {status.radio.state} · Profile verified: {status.radio.profileVerified ? 'Yes' : 'No'} · Last result: {status.radio.lastResult || '—'}
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 600 }}>Heap & Clock</TableCell>
                        <TableCell sx={{ overflowWrap: 'anywhere' }}>
                          Internal free: {formatBytes(status.heap.internalFree)} (min {formatBytes(status.heap.internalMinFree)}) · PSRAM free: {formatBytes(status.heap.psramFree)} · Clock floor: {status.clock.floorSet ? 'Set' : 'Unset'}
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 600 }}>Security & Config</TableCell>
                        <TableCell sx={{ overflowWrap: 'anywhere' }}>
                          {statusDisplay.flashEncryptionLabel} · {statusDisplay.nvsEncryptionLabel} · Config: {status.config.lastChange}
                        </TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </Box>
              </Stack>
            )}

            <Divider />

            <Stack spacing={1.5}>
              <Typography variant="subtitle2">Local sign-in & break-glass (Security 2)</Typography>
              <Typography variant="caption" color="text.secondary">
                Use a one-time grant while online or the break-glass password while offline to unlock LAN (`GET /`)
                or Bluetooth (`p4-wifi6` / `p4-nano`) local settings.
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'center' }, flexWrap: 'wrap' }}>
                <TextField
                  select
                  size="small"
                  label="Grant TTL"
                  value={grantTtlS}
                  disabled={adminState.writesDisabled || !localAuthSupported || grantBusy}
                  onChange={(e) => setGrantTtlS(Number(e.target.value))}
                  sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 130 } }}
                >
                  <MenuItem value={60}>1 min</MenuItem>
                  <MenuItem value={300}>5 min</MenuItem>
                  <MenuItem value={600}>10 min</MenuItem>
                </TextField>
                <Button
                  size="small"
                  variant="contained"
                  disabled={adminState.writesDisabled || !localAuthSupported || grantBusy}
                  onClick={() => { void handleIssueGrant(); }}
                >
                  Issue one-time local sign-in
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  color="warning"
                  disabled={effectiveBridge.online || breakGlassBusy}
                  onClick={() => { void handleRevealBreakGlass(); }}
                >
                  Reveal offline local user
                </Button>
              </Stack>
              {effectiveBridge.online && (
                <Typography variant="caption" color="text.secondary">
                  Offline break-glass reveal is disabled while the bridge is online. Use a one-time local sign-in grant instead.
                </Typography>
              )}
              {grantResult && (
                <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-3)' }}>
                  <Stack spacing={1}>
                    <Typography variant="caption" color="text.secondary">
                      One-time grant ({grantResult.ttlS}s, expires {grantResult.expiresAt}) — shown once:
                    </Typography>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                      <Chip
                        size="small"
                        label={`User: ${grantResult.username}`}
                        onClick={() => { void copyCredential('grant-user', grantResult.username); }}
                      />
                      <Chip
                        size="small"
                        color="primary"
                        label={`Password: ${grantResult.password}`}
                        onClick={() => { void copyCredential('grant-password', grantResult.password); }}
                      />
                      <Button
                        size="small"
                        variant="text"
                        onClick={() => { void copyCredential('grant-password', grantResult.password); }}
                      >
                        {copiedSecret === 'grant-password' ? 'Copied' : 'Copy password'}
                      </Button>
                    </Stack>
                  </Stack>
                </Paper>
              )}
              {breakGlassResult && (
                <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-3)' }}>
                  <Stack spacing={1}>
                    <Typography variant="caption" color="text.secondary">
                      Break-glass credential (generation {breakGlassResult.generation}, revealed {breakGlassResult.revealedAt}) — re-rolls automatically on next reconnect:
                    </Typography>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                      <Chip
                        size="small"
                        label={`User: ${breakGlassResult.username}`}
                        onClick={() => { void copyCredential('bg-user', breakGlassResult.username); }}
                      />
                      <Chip
                        size="small"
                        color="warning"
                        label={`Password: ${breakGlassResult.password}`}
                        onClick={() => { void copyCredential('bg-password', breakGlassResult.password); }}
                      />
                      <Button
                        size="small"
                        variant="text"
                        onClick={() => { void copyCredential('bg-password', breakGlassResult.password); }}
                      >
                        {copiedSecret === 'bg-password' ? 'Copied' : 'Copy password'}
                      </Button>
                    </Stack>
                  </Stack>
                </Paper>
              )}
            </Stack>
          </Stack>
        )}

        {tab === 'logs' && (
          <Stack spacing={1.5}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
              <Field label="Since byte">
                <TextField
                  size="small"
                  value={logsSince}
                  onChange={(e) => setLogsSince(e.target.value)}
                  sx={{ width: { xs: '100%', sm: 'auto' } }}
                  slotProps={{ htmlInput: { 'aria-label': 'Logs since byte' } }}
                />
              </Field>
              <Field label="Max bytes">
                <TextField
                  size="small"
                  type="number"
                  value={logsMax}
                  onChange={(e) => setLogsMax(e.target.value)}
                  sx={{ width: { xs: '100%', sm: 'auto' } }}
                  slotProps={{ htmlInput: { min: 1, max: 2048, 'aria-label': 'Logs max bytes' } }}
                />
              </Field>
              <Button size="small" variant="outlined" disabled={adminState.readsDisabled || logsLoading} onClick={() => { void loadLogs(); }}>
                Refresh
              </Button>
              <Button
                size="small"
                variant="contained"
                disabled={adminState.readsDisabled || logsLoading || !logs}
                onClick={() => { if (logs) void loadLogs(logs.next); }}
              >
                Load newer
              </Button>
              {logsLoading && <CircularProgress size={16} />}
            </Stack>
            {logs?.lost && (
              <Alert severity="warning">Older lines were overwritten.</Alert>
            )}
            <Box
              component="pre"
              sx={{
                p: 1.5,
                m: 0,
                borderRadius: 1,
                bgcolor: 'var(--md-stack-3)',
                fontFamily: 'monospace',
                fontSize: '0.75rem',
                maxHeight: 320,
                maxWidth: '100%',
                overflow: 'auto',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                overflowWrap: 'anywhere',
              }}
            >
              {logs ? (logs.lines.length > 0 ? logs.lines.join('\n') : 'No log output.') : 'No log output loaded.'}
            </Box>
          </Stack>
        )}

        {tab === 'network' && (
          <Stack spacing={2}>
            {trial && trial.status === 'pending' && (
              <Alert severity="info">
                <Stack spacing={0.5}>
                  <Typography variant="body2">
                    300 s auto-revert trial in progress{typeof trial.remainingS === 'number' ? ` (${trial.remainingS}s remaining)` : ''}…
                  </Typography>
                  <LinearProgress />
                </Stack>
              </Alert>
            )}
            {configLoading && <CircularProgress size={20} />}
            {configDraft && (
              <Stack spacing={2}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  <Field label="Hostname">
                    <TextField
                      size="small"
                      value={configDraft.hostname}
                      disabled={adminState.writesDisabled || configSaving}
                      error={Boolean(configErrors.hostname)}
                      helperText={configErrors.hostname}
                      sx={{ width: { xs: '100%', sm: 'auto' } }}
                      onChange={(e) => setConfigDraft({ ...configDraft, hostname: e.target.value })}
                    />
                  </Field>
                  <Field label="Network mode">
                    <TextField
                      select
                      size="small"
                      value={configDraft.netMode}
                      disabled={adminState.writesDisabled || configSaving}
                      sx={{ width: { xs: '100%', sm: 'auto' } }}
                      onChange={(e) => setConfigDraft({ ...configDraft, netMode: e.target.value === 'static' ? 'static' : 'dhcp' })}
                    >
                      <MenuItem value="dhcp">DHCP</MenuItem>
                      <MenuItem value="static">Static IPv4</MenuItem>
                    </TextField>
                  </Field>
                  <Field label="Ethernet PHY mode">
                    <TextField
                      select
                      size="small"
                      value={configDraft.ethPhyMode ?? 0}
                      disabled={adminState.writesDisabled || configSaving}
                      error={Boolean(configErrors.ethPhyMode)}
                      helperText={configErrors.ethPhyMode}
                      sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 150 } }}
                      onChange={(e) => setConfigDraft({ ...configDraft, ethPhyMode: Number(e.target.value) })}
                    >
                      <MenuItem value={0}>Auto</MenuItem>
                      <MenuItem value={4}>10M Half</MenuItem>
                      <MenuItem value={3}>10M Full</MenuItem>
                      <MenuItem value={2}>100M Half</MenuItem>
                      <MenuItem value={1}>100M Full</MenuItem>
                    </TextField>
                  </Field>
                  <Field label="Server URL (wss://)">
                    <TextField
                      size="small"
                      sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 260 } }}
                      value={configDraft.serverUrl}
                      disabled={adminState.writesDisabled || configSaving}
                      error={Boolean(configErrors.serverUrl)}
                      helperText={configErrors.serverUrl}
                      onChange={(e) => setConfigDraft({ ...configDraft, serverUrl: e.target.value })}
                    />
                  </Field>
                </Stack>

                {configDraft.netMode === 'static' && (
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                    <Field label="IP address">
                      <TextField
                        size="small"
                        value={configDraft.ip}
                        disabled={adminState.writesDisabled || configSaving}
                        error={Boolean(configErrors.ip)}
                        helperText={configErrors.ip}
                        sx={{ width: { xs: '100%', sm: 'auto' } }}
                        onChange={(e) => setConfigDraft({ ...configDraft, ip: e.target.value })}
                      />
                    </Field>
                    <Field label="Netmask">
                      <TextField
                        size="small"
                        value={configDraft.mask}
                        disabled={adminState.writesDisabled || configSaving}
                        error={Boolean(configErrors.mask)}
                        helperText={configErrors.mask}
                        sx={{ width: { xs: '100%', sm: 'auto' } }}
                        onChange={(e) => setConfigDraft({ ...configDraft, mask: e.target.value })}
                      />
                    </Field>
                    <Field label="Gateway">
                      <TextField
                        size="small"
                        value={configDraft.gw}
                        disabled={adminState.writesDisabled || configSaving}
                        error={Boolean(configErrors.gw)}
                        helperText={configErrors.gw}
                        sx={{ width: { xs: '100%', sm: 'auto' } }}
                        onChange={(e) => setConfigDraft({ ...configDraft, gw: e.target.value })}
                      />
                    </Field>
                    <Field label="DNS">
                      <TextField
                        size="small"
                        value={configDraft.dns}
                        disabled={adminState.writesDisabled || configSaving}
                        error={Boolean(configErrors.dns)}
                        helperText={configErrors.dns}
                        sx={{ width: { xs: '100%', sm: 'auto' } }}
                        onChange={(e) => setConfigDraft({ ...configDraft, dns: e.target.value })}
                      />
                    </Field>
                  </Stack>
                )}

                <Divider />

                <Stack spacing={1.25}>
                  <Typography variant="subtitle2">DNS</Typography>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                    <Field label="Primary DNS">
                      <TextField
                        size="small"
                        placeholder="Blank = DHCP"
                        value={configDraft.dnsPrimary ?? ''}
                        disabled={adminState.writesDisabled || configSaving}
                        error={Boolean(configErrors.dnsPrimary)}
                        helperText={configErrors.dnsPrimary}
                        sx={{ width: { xs: '100%', sm: 'auto' } }}
                        onChange={(e) => setConfigDraft({ ...configDraft, dnsPrimary: e.target.value })}
                      />
                    </Field>
                    <Field label="Backup DNS">
                      <TextField
                        size="small"
                        placeholder="Blank = DHCP"
                        value={configDraft.dnsBackup ?? ''}
                        disabled={adminState.writesDisabled || configSaving}
                        error={Boolean(configErrors.dnsBackup)}
                        helperText={configErrors.dnsBackup}
                        sx={{ width: { xs: '100%', sm: 'auto' } }}
                        onChange={(e) => setConfigDraft({ ...configDraft, dnsBackup: e.target.value })}
                      />
                    </Field>
                  </Stack>
                </Stack>

                <Divider />

                <Stack spacing={1.25}>
                  <Typography variant="subtitle2">mDNS</Typography>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} useFlexGap sx={{ alignItems: { sm: 'center' }, flexWrap: 'wrap' }}>
                    <FormControlLabel
                      sx={{ ml: 0, mr: 0 }}
                      control={
                        <Switch
                          size="small"
                          checked={configDraft.mdnsEnabled ?? true}
                          disabled={adminState.writesDisabled || configSaving}
                          onChange={(e) => setConfigDraft({ ...configDraft, mdnsEnabled: e.target.checked })}
                        />
                      }
                      label="Enable mDNS"
                    />
                    <FormControlLabel
                      sx={{ ml: 0, mr: 0 }}
                      control={
                        <Switch
                          size="small"
                          checked={useMdnsOverride}
                          disabled={adminState.writesDisabled || configSaving}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setUseMdnsOverride(checked);
                            if (!checked) {
                              setConfigDraft({ ...configDraft, mdnsHostname: '' });
                            }
                          }}
                        />
                      }
                      label="Override mDNS hostname"
                    />
                  </Stack>
                  {useMdnsOverride && (
                    <Box>
                      <Field label="mDNS hostname">
                        <TextField
                          size="small"
                          placeholder="doorking-bridge"
                          value={configDraft.mdnsHostname ?? ''}
                          disabled={adminState.writesDisabled || configSaving}
                          error={Boolean(configErrors.mdnsHostname)}
                          helperText={configErrors.mdnsHostname}
                          sx={{ width: { xs: '100%', sm: 'auto' } }}
                          onChange={(e) => setConfigDraft({ ...configDraft, mdnsHostname: e.target.value })}
                        />
                      </Field>
                    </Box>
                  )}
                </Stack>

                <Divider />

                <Stack spacing={1.25}>
                  <Typography variant="subtitle2">NTP &amp; Timezone</Typography>
                  <FormControlLabel
                    sx={{ ml: 0, mr: 0 }}
                    control={
                      <Switch
                        size="small"
                        checked={configDraft.ntpEnabled ?? true}
                        disabled={adminState.writesDisabled || configSaving}
                        onChange={(e) => setConfigDraft({ ...configDraft, ntpEnabled: e.target.checked })}
                      />
                    }
                    label="Enable SNTP"
                  />
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                    <Field label="NTP Server">
                      <TextField
                        size="small"
                        placeholder="pool.ntp.org"
                        value={configDraft.ntpServer ?? ''}
                        disabled={adminState.writesDisabled || configSaving}
                        error={Boolean(configErrors.ntpServer)}
                        helperText={configErrors.ntpServer}
                        sx={{ width: { xs: '100%', sm: 'auto' } }}
                        onChange={(e) => setConfigDraft({ ...configDraft, ntpServer: e.target.value })}
                      />
                    </Field>
                    <Field label="Timezone">
                      <TextField
                        size="small"
                        placeholder="America/Chicago"
                        value={configDraft.timezone ?? ''}
                        disabled={adminState.writesDisabled || configSaving}
                        error={Boolean(configErrors.timezone)}
                        helperText={configErrors.timezone ?? 'IANA name (America/Chicago) or POSIX TZ'}
                        sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 220 } }}
                        onChange={(e) => setConfigDraft({ ...configDraft, timezone: e.target.value })}
                      />
                    </Field>
                  </Stack>
                </Stack>

                <Divider />

                <Stack spacing={1.25}>
                  <Typography variant="subtitle2">Network Watchdog</Typography>
                  <FormControlLabel
                    sx={{ ml: 0, mr: 0 }}
                    control={
                      <Switch
                        size="small"
                        checked={configDraft.watchdogEnabled ?? false}
                        disabled={adminState.writesDisabled || configSaving}
                        onChange={(e) => setConfigDraft({ ...configDraft, watchdogEnabled: e.target.checked })}
                      />
                    }
                    label="Enable Watchdog"
                  />
                  <Box>
                    <Field label="Timeout (seconds)">
                      <TextField
                        size="small"
                        type="number"
                        value={configDraft.watchdogTimeoutS ?? 300}
                        disabled={adminState.writesDisabled || configSaving}
                        error={Boolean(configErrors.watchdogTimeoutS)}
                        helperText={configErrors.watchdogTimeoutS ?? '120–3600 seconds'}
                        sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 150 } }}
                        slotProps={{ htmlInput: { min: 120, max: 3600 } }}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          setConfigDraft({
                            ...configDraft,
                            watchdogTimeoutS: raw === '' ? undefined : Number(raw),
                          });
                        }}
                      />
                    </Field>
                  </Box>
                </Stack>

                {bleFeatureSupported && (
                  <>
                    <Divider />
                    <Stack spacing={1}>
                      <Typography variant="subtitle2">Bluetooth (BLE)</Typography>
                      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
                        <FormControlLabel
                          sx={{ ml: 0, mr: 0 }}
                          control={
                            <Switch
                              size="small"
                              checked={Boolean(status?.bleActive)}
                              disabled={adminState.writesDisabled || bleBusy}
                              onChange={(e) => { void handleToggleBle(e.target.checked); }}
                            />
                          }
                          label="Bluetooth provisioning (BLE)"
                        />
                        {bleBusy && <CircularProgress size={16} />}
                      </Stack>
                    </Stack>
                  </>
                )}

                {adminState.hasWifi && (
                  <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-3)' }}>
                    <Stack spacing={0.5}>
                      <Typography variant="body2">
                        Wi-Fi SSID (read-only): <strong>{configDraft.wifiSsid || 'Not configured'}</strong>
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {BRIDGE_ADMIN_MESSAGES.wifiReadOnlyHint}
                      </Typography>
                    </Stack>
                  </Paper>
                )}

                <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <Button
                    size="small"
                    variant="contained"
                    disabled={adminState.writesDisabled || configSaving || !configHasChanges || configHasErrors}
                    onClick={() => { void handleSaveConfig(); }}
                  >
                    {configNeedsRestart ? 'Save & test (300s auto-revert)' : 'Save live settings'}
                  </Button>
                  <Button
                    size="small"
                    variant="outlined"
                    disabled={adminState.readsDisabled || configLoading}
                    onClick={() => { void loadConfig(); }}
                  >
                    Reload
                  </Button>
                </Stack>
              </Stack>
            )}
          </Stack>
        )}

        {tab === 'device' && (
          <Stack spacing={2}>
            <Paper elevation={0} sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, bgcolor: 'var(--md-stack-3)', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
              <Stack spacing={1.5}>
                <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  <Typography variant="subtitle2">RTC / Hardware Clock</Typography>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    {(rtcLoading || rtcBusy) && <CircularProgress size={16} />}
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={adminState.readsDisabled || rtcLoading || rtcBusy}
                      onClick={() => { void loadRtc(); }}
                    >
                      Refresh
                    </Button>
                    <Button
                      size="small"
                      variant="contained"
                      disabled={adminState.writesDisabled || rtcLoading || rtcBusy}
                      onClick={() => { void handleSyncBrowserClock(); }}
                    >
                      Sync from Browser Clock
                    </Button>
                  </Stack>
                </Stack>
                {rtc && (
                  <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                    <Chip size="small" variant="outlined" label={`UTC: ${rtc.iso}`} />
                    <Chip size="small" variant="outlined" label={`Epoch: ${rtc.epoch}`} />
                    <Chip
                      size="small"
                      color={rtc.sntpSynced ? 'success' : 'default'}
                      variant={rtc.sntpSynced ? 'filled' : 'outlined'}
                      label={rtc.sntpSynced ? 'SNTP synced' : 'Not SNTP synced'}
                    />
                    <Chip size="small" variant="outlined" label={`TZ: ${rtc.timezone || 'UTC'}`} />
                  </Stack>
                )}
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
                  <Field label="Manual Epoch or ISO-8601">
                    <TextField
                      size="small"
                      placeholder="1765756800 or 2026-12-15T12:00:00Z"
                      value={rtcInput}
                      disabled={adminState.writesDisabled || rtcBusy}
                      sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 260 } }}
                      onChange={(e) => setRtcInput(e.target.value)}
                    />
                  </Field>
                  <Button
                    size="small"
                    variant="outlined"
                    disabled={adminState.writesDisabled || rtcBusy || !rtcInput.trim()}
                    onClick={() => { void handleSetManualRtc(); }}
                  >
                    Set Clock
                  </Button>
                </Stack>
              </Stack>
            </Paper>

            <Paper elevation={0} sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, bgcolor: 'var(--md-stack-3)', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
              <Stack spacing={1.5}>
                <Typography variant="subtitle2">Syslog (UDP)</Typography>
                {configLoading && <CircularProgress size={16} />}
                {configDraft && (
                  <>
                    <FormControlLabel
                      sx={{ ml: 0, mr: 0 }}
                      control={
                        <Switch
                          size="small"
                          checked={configDraft.syslogEnabled ?? false}
                          disabled={adminState.writesDisabled || syslogSaving}
                          onChange={(e) => setConfigDraft({ ...configDraft, syslogEnabled: e.target.checked })}
                        />
                      }
                      label="Enable Syslog"
                    />
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                      <Field label="Syslog Host">
                        <TextField
                          size="small"
                          placeholder="logs.example.com or 192.168.1.50"
                          value={configDraft.syslogHost ?? ''}
                          disabled={adminState.writesDisabled || syslogSaving}
                          error={Boolean(configErrors.syslogHost)}
                          helperText={configErrors.syslogHost}
                          sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 220 } }}
                          onChange={(e) => setConfigDraft({ ...configDraft, syslogHost: e.target.value })}
                        />
                      </Field>
                      <Field label="Syslog Port">
                        <TextField
                          size="small"
                          type="number"
                          value={configDraft.syslogPort ?? 514}
                          disabled={adminState.writesDisabled || syslogSaving}
                          error={Boolean(configErrors.syslogPort)}
                          helperText={configErrors.syslogPort}
                          sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 120 } }}
                          slotProps={{ htmlInput: { min: 1, max: 65535 } }}
                          onChange={(e) => {
                            const raw = e.target.value.trim();
                            setConfigDraft({
                              ...configDraft,
                              syslogPort: raw === '' ? undefined : Number(raw),
                            });
                          }}
                        />
                      </Field>
                    </Stack>
                    <Box>
                      <Button
                        size="small"
                        variant="contained"
                        disabled={adminState.writesDisabled || syslogSaving || !syslogHasChanges || syslogHasErrors}
                        onClick={() => { void handleSaveSyslog(); }}
                      >
                        Save Syslog
                      </Button>
                    </Box>
                  </>
                )}
              </Stack>
            </Paper>

            <Paper elevation={0} sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, bgcolor: 'var(--md-stack-3)', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
              <Stack spacing={1.5}>
                <Typography variant="subtitle2">Runtime Log Level</Typography>
                <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  {(['*', 'ws_link', 'ota_mgr', 'wifi_mgr', 'eh_host_feat_rpc'] as const).map((tagChip) => (
                    <Chip
                      key={tagChip}
                      size="small"
                      label={tagChip}
                      variant={logLevelTag.trim() === tagChip ? 'filled' : 'outlined'}
                      color={logLevelTag.trim() === tagChip ? 'primary' : 'default'}
                      onClick={() => setLogLevelTag(tagChip)}
                    />
                  ))}
                </Stack>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
                  <Field label="Tag">
                    <TextField
                      size="small"
                      placeholder="*"
                      value={logLevelTag}
                      disabled={adminState.writesDisabled || logLevelBusy}
                      sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 180 } }}
                      onChange={(e) => setLogLevelTag(e.target.value)}
                    />
                  </Field>
                  <Field label="Level">
                    <TextField
                      select
                      size="small"
                      value={logLevelValue}
                      disabled={adminState.writesDisabled || logLevelBusy}
                      sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 140 } }}
                      onChange={(e) => setLogLevelValue(e.target.value as BridgeLogLevel)}
                    >
                      <MenuItem value="none">none</MenuItem>
                      <MenuItem value="error">error</MenuItem>
                      <MenuItem value="warn">warn</MenuItem>
                      <MenuItem value="info">info</MenuItem>
                      <MenuItem value="debug">debug</MenuItem>
                      <MenuItem value="verbose">verbose</MenuItem>
                    </TextField>
                  </Field>
                  <Button
                    size="small"
                    variant="contained"
                    disabled={adminState.writesDisabled || logLevelBusy}
                    onClick={() => { void handleApplyLogLevel(); }}
                  >
                    Apply Log Level
                  </Button>
                  {logLevelBusy && <CircularProgress size={16} />}
                </Stack>
              </Stack>
            </Paper>

            <Paper elevation={0} sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, bgcolor: 'var(--md-stack-3)', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
              <Stack spacing={1.5}>
                <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <Typography variant="subtitle2">Crash / Core Dump</Typography>
                  {(coredumpLoading || coredumpBusy) && <CircularProgress size={16} />}
                </Stack>
                <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                  {coredump === null
                    ? 'Not checked yet.'
                    : !coredump.present
                      ? 'None stored'
                      : `Present · ${(coredump.totalBytes / 1024).toFixed(1)} KB${coredump.summary ? ` · ${coredump.summary.task} @ ${coredump.summary.pc}` : ''}`}
                </Typography>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  <Button
                    size="small"
                    variant="outlined"
                    disabled={adminState.readsDisabled || coredumpLoading || coredumpBusy}
                    onClick={() => { void loadCoredump(); }}
                  >
                    Check
                  </Button>
                  <Button
                    size="small"
                    variant="contained"
                    disabled={adminState.readsDisabled || coredumpLoading || coredumpBusy || !coredump?.present}
                    onClick={() => { void handleDownloadCoredump(); }}
                  >
                    Download Core Dump (.elf)
                  </Button>
                  <Button
                    size="small"
                    variant="outlined"
                    color="error"
                    disabled={adminState.writesDisabled || coredumpLoading || coredumpBusy || !coredump?.present}
                    onClick={() => { void handleEraseCoredump(); }}
                  >
                    Erase Core Dump
                  </Button>
                </Stack>
              </Stack>
            </Paper>

            {(onRevoke || onForget) && (
              <Paper elevation={0} sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, bgcolor: 'var(--md-stack-3)', border: '1px solid', borderColor: 'color-mix(in srgb, var(--mui-palette-error-main) 40%, transparent)', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
                <Stack spacing={1.5}>
                  <Typography variant="subtitle2" color="error">Bridge Registration</Typography>
                  {onRevoke && (
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between' }}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>Revoke bridge</Typography>
                        <Typography variant="caption" color="text.secondary">
                          Immediately disconnects this bridge, stops any running job, and blocks it from reconnecting until it is forgotten and re-claimed.
                        </Typography>
                      </Box>
                      <Button
                        size="small"
                        variant="outlined"
                        color="error"
                        sx={{ flexShrink: 0, alignSelf: { xs: 'flex-start', sm: 'center' } }}
                        disabled={actionBusy || effectiveBridge.state === 'revoked' || effectiveBridge.revokedAt !== null}
                        onClick={onRevoke}
                      >
                        Revoke
                      </Button>
                    </Stack>
                  )}
                  {onRevoke && onForget && <Divider />}
                  {onForget && (
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between' }}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>Forget bridge</Typography>
                        <Typography variant="caption" color="text.secondary">
                          Permanently removes this bridge registration from this gate. Active bridges must be revoked or switched to another bridge first.
                        </Typography>
                      </Box>
                      <Tooltip title={forgetTitle}>
                        <span>
                          <Button
                            size="small"
                            variant="outlined"
                            color="error"
                            sx={{ flexShrink: 0 }}
                            disabled={actionBusy || forgetBlocked}
                            onClick={onForget}
                          >
                            Forget
                          </Button>
                        </span>
                      </Tooltip>
                    </Stack>
                  )}
                </Stack>
              </Paper>
            )}
          </Stack>
        )}

        {tab === 'radio' && (
          <Stack spacing={2}>
            {detectedRadio === 'sh-l1a' && e220Supported && (
              <Paper elevation={0} sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, bgcolor: 'var(--md-stack-3)', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
                <Stack spacing={2}>
                  <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                    SH-L1A (USB) Radio Config
                  </Typography>
                  <Alert severity="info">
                    Flip the SH-L1A slide switch to <strong>Config</strong>, click <strong>Read Radio</strong>, adjust settings, click <strong>Save to Radio</strong>, then flip the switch back to <strong>Data</strong>.
                  </Alert>
                  <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                    <Button
                      size="small"
                      variant="contained"
                      disabled={adminState.readsDisabled || e220Loading || e220Saving}
                      onClick={() => { void handleReadE220(); }}
                    >
                      Read Radio
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={adminState.writesDisabled || !e220Draft || e220Loading || e220Saving}
                      onClick={handleApplyDoorkingPreset}
                    >
                      Apply DoorKing 19200 Preset
                    </Button>
                    {e220MatchesPreset && (
                      <CheckCircleIcon
                        aria-label="DoorKing 19200 preset active"
                        sx={{ fontSize: 22, color: 'success.main', flexShrink: 0 }}
                      />
                    )}
                    {(e220Loading || e220Saving) && <CircularProgress size={18} />}
                  </Stack>

                  {e220Error && <Alert severity="error">{e220Error}</Alert>}

                  {e220Config && e220Draft && e220Band && (
                    <Stack spacing={2}>
                      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                        <Chip size="small" variant="outlined" label={`Model: ${e220Config.devType}`} />
                        <Chip size="small" variant="outlined" label={`Firmware: v${e220Config.verMajor}.${e220Config.verMinor} (${e220Config.fwCode})`} />
                        <Chip size="small" variant="outlined" label={`Band: ${e220Band.label}`} />
                        <Chip
                          size="small"
                          variant="outlined"
                          color="primary"
                          label={`Frequency: ${e220LiveFreqKhz !== null ? `${(e220LiveFreqKhz / 1000).toFixed(3)} MHz` : '—'}`}
                        />
                        <Chip size="small" variant="outlined" label={`Key: ${e220Config.keySet ? 'Set' : 'Default (0)'}`} />
                      </Stack>

                      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                        <Field label="UART Baud">
                          <TextField
                            select
                            size="small"
                            value={e220Draft.baudIdx}
                            disabled={adminState.writesDisabled || e220Loading || e220Saving}
                            helperText={e220Draft.baudIdx !== 4 ? 'DoorKing requires 19200 bps.' : 'Matches DoorKing 19200'}
                            sx={{ width: { xs: '100%', sm: 'auto' } }}
                            onChange={(e) => setE220Draft({ ...e220Draft, baudIdx: Number(e.target.value) })}
                          >
                            {E220_BAUD_OPTIONS.map((baud, idx) => (
                              <MenuItem key={baud} value={idx}>
                                {baud === 19200 ? '19200 bps (DoorKing)' : `${baud} bps`}
                              </MenuItem>
                            ))}
                          </TextField>
                        </Field>

                        <Field label="Parity">
                          <TextField
                            select
                            size="small"
                            value={e220Draft.parityIdx}
                            disabled={adminState.writesDisabled || e220Loading || e220Saving}
                            sx={{ width: { xs: '100%', sm: 'auto' } }}
                            onChange={(e) => setE220Draft({ ...e220Draft, parityIdx: Number(e.target.value) })}
                          >
                            {E220_PARITY_OPTIONS.map((parity, idx) => (
                              <MenuItem key={parity} value={idx}>{parity}</MenuItem>
                            ))}
                          </TextField>
                        </Field>

                        <Field label="Air Rate">
                          <TextField
                            select
                            size="small"
                            value={e220Draft.airRateIdx}
                            disabled={adminState.writesDisabled || e220Loading || e220Saving}
                            error={e220Draft.airRateIdx < 5}
                            helperText={e220Draft.airRateIdx < 5 ? 'Air rate below 19.2 Kbps may throttle DoorKing 19200 traffic.' : undefined}
                            sx={{ width: { xs: '100%', sm: 'auto' } }}
                            onChange={(e) => setE220Draft({ ...e220Draft, airRateIdx: Number(e.target.value) })}
                          >
                            {E220_AIR_RATE_OPTIONS.map((rate, idx) => (
                              <MenuItem key={rate} value={idx}>{rate}</MenuItem>
                            ))}
                          </TextField>
                        </Field>

                        <Field label="Packet Size">
                          <TextField
                            select
                            size="small"
                            value={e220Draft.packetSizeIdx}
                            disabled={adminState.writesDisabled || e220Loading || e220Saving}
                            sx={{ width: { xs: '100%', sm: 'auto' } }}
                            onChange={(e) => setE220Draft({ ...e220Draft, packetSizeIdx: Number(e.target.value) })}
                          >
                            {E220_PACKET_SIZE_OPTIONS.map((bytes, idx) => (
                              <MenuItem key={bytes} value={idx}>{bytes} B</MenuItem>
                            ))}
                          </TextField>
                        </Field>

                        <Field label="TX Power">
                          <TextField
                            select
                            size="small"
                            value={e220Draft.powerIdx}
                            disabled={adminState.writesDisabled || e220Loading || e220Saving}
                            sx={{ width: { xs: '100%', sm: 'auto' } }}
                            onChange={(e) => setE220Draft({ ...e220Draft, powerIdx: Number(e.target.value) })}
                          >
                            {getE220PowerOptions(e220Config.capDbm).map((dbm, idx) => (
                              <MenuItem key={dbm} value={idx}>{dbm} dBm{idx === 0 ? ' (Max)' : ''}</MenuItem>
                            ))}
                          </TextField>
                        </Field>

                        <Field label="WOR Cycle">
                          <TextField
                            select
                            size="small"
                            value={e220Draft.worCycleIdx}
                            disabled={adminState.writesDisabled || e220Loading || e220Saving}
                            sx={{ width: { xs: '100%', sm: 'auto' } }}
                            onChange={(e) => setE220Draft({ ...e220Draft, worCycleIdx: Number(e.target.value) })}
                          >
                            {E220_WOR_CYCLE_OPTIONS.map((ms, idx) => (
                              <MenuItem key={ms} value={idx}>{ms} ms</MenuItem>
                            ))}
                          </TextField>
                        </Field>

                        <Field label="Address (0–65535)">
                          <TextField
                            size="small"
                            type="number"
                            value={e220Draft.address}
                            disabled={adminState.writesDisabled || e220Loading || e220Saving}
                            error={Boolean(e220Errors.address)}
                            helperText={e220Errors.address}
                            sx={{ width: { xs: '100%', sm: 'auto' } }}
                            slotProps={{ htmlInput: { min: 0, max: 65535 } }}
                            onChange={(e) => setE220Draft({ ...e220Draft, address: Number(e.target.value) })}
                          />
                        </Field>

                        <Field label={`Channel (0–${e220Band.maxChannel})`}>
                          <TextField
                            size="small"
                            type="number"
                            value={e220Draft.channel}
                            disabled={adminState.writesDisabled || e220Loading || e220Saving}
                            error={Boolean(e220Errors.channel)}
                            helperText={
                              e220Errors.channel
                              ?? (e220LiveFreqKhz !== null ? `${(e220LiveFreqKhz / 1000).toFixed(3)} MHz` : undefined)
                            }
                            sx={{ width: { xs: '100%', sm: 'auto' } }}
                            slotProps={{ htmlInput: { min: 0, max: e220Band.maxChannel } }}
                            onChange={(e) => setE220Draft({ ...e220Draft, channel: Number(e.target.value) })}
                          />
                        </Field>

                        <Field label="Encryption Key (0–65535)">
                          <TextField
                            size="small"
                            type="number"
                            placeholder="0 = unencrypted (write-only)"
                            value={e220KeyText}
                            disabled={adminState.writesDisabled || e220Loading || e220Saving}
                            error={Boolean(e220Errors.key)}
                            helperText={e220Errors.key ?? 'E220 keys are write-only (read returns 0). Re-enter your key on every Save, or leave blank for 0.'}
                            sx={{ width: { xs: '100%', sm: 'auto' } }}
                            slotProps={{ htmlInput: { min: 0, max: 65535 } }}
                            onChange={(e) => setE220KeyText(e.target.value)}
                          />
                        </Field>
                      </Stack>

                      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} useFlexGap sx={{ flexWrap: 'wrap' }}>
                        <FormControlLabel
                          sx={{ ml: 0, mr: 0 }}
                          control={
                            <Switch
                              size="small"
                              checked={e220Draft.fixedMode}
                              disabled={adminState.writesDisabled || e220Loading || e220Saving}
                              onChange={(e) => setE220Draft({ ...e220Draft, fixedMode: e.target.checked })}
                            />
                          }
                          label="Fixed Transmit Mode (off = Transparent)"
                        />
                        <FormControlLabel
                          sx={{ ml: 0, mr: 0 }}
                          control={
                            <Switch
                              size="small"
                              checked={e220Draft.rssiByte}
                              disabled={adminState.writesDisabled || e220Loading || e220Saving}
                              onChange={(e) => setE220Draft({ ...e220Draft, rssiByte: e.target.checked })}
                            />
                          }
                          label="Append RSSI Byte"
                        />
                        <FormControlLabel
                          sx={{ ml: 0, mr: 0 }}
                          control={
                            <Switch
                              size="small"
                              checked={e220Draft.channelRssi}
                              disabled={adminState.writesDisabled || e220Loading || e220Saving}
                              onChange={(e) => setE220Draft({ ...e220Draft, channelRssi: e.target.checked })}
                            />
                          }
                          label="Channel RSSI"
                        />
                        <FormControlLabel
                          sx={{ ml: 0, mr: 0 }}
                          control={
                            <Switch
                              size="small"
                              checked={e220Draft.lbt}
                              disabled={adminState.writesDisabled || e220Loading || e220Saving}
                              onChange={(e) => setE220Draft({ ...e220Draft, lbt: e.target.checked })}
                            />
                          }
                          label="LBT"
                        />
                        <FormControlLabel
                          sx={{ ml: 0, mr: 0 }}
                          control={
                            <Switch
                              size="small"
                              checked={e220Draft.worTx}
                              disabled={adminState.writesDisabled || e220Loading || e220Saving}
                              onChange={(e) => setE220Draft({ ...e220Draft, worTx: e.target.checked })}
                            />
                          }
                          label="WOR TX Mode"
                        />
                      </Stack>

                      {e220Draft.rssiByte && (
                        <Alert severity="error">
                          Must be OFF for DoorKing — breaks RS-232 checksums
                        </Alert>
                      )}

                      <Box>
                        <Button
                          size="small"
                          variant="contained"
                          disabled={adminState.writesDisabled || e220Loading || e220Saving || hasE220Errors}
                          onClick={() => { void handleSaveE220(); }}
                        >
                          Save to Radio
                        </Button>
                      </Box>
                    </Stack>
                  )}
                </Stack>
              </Paper>
            )}
            {detectedRadio === 'waveshare' && (
              <Paper elevation={0} sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, bgcolor: 'var(--md-stack-3)', minWidth: 0, maxWidth: '100%', overflow: 'hidden' }}>
                <Stack spacing={2}>
                  <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                    Waveshare (USB) Radio &amp; AT
                  </Typography>
            {adminState.radioDisabledReason && (
              <Alert severity="warning">{adminState.radioDisabledReason}</Alert>
            )}
            {radioInfo && !adminState.readSupported && adminState.readRadioDisabledReason && (
              <Alert severity="info">{adminState.readRadioDisabledReason}</Alert>
            )}
            {effectiveBridge.radio && effectiveBridge.radio !== 'ok' && (
              <Alert severity="warning">
                Radio state is <strong>{effectiveBridge.radio}</strong>. Use Recover Radio to return the stick to normal stream mode.
              </Alert>
            )}
            <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Button
                variant={effectiveBridge.radio && effectiveBridge.radio !== 'ok' ? 'contained' : 'outlined'}
                color="warning"
                disabled={adminState.recoverDisabled || radioBusy}
                onClick={() => { void handleRecoverRadio(); }}
              >
                Recover Radio
              </Button>
              <Button
                size="small"
                variant="outlined"
                disabled={adminState.readsDisabled || radioLoading}
                onClick={() => { void loadRadio(); }}
              >
                Refresh radio info
              </Button>
              {radioInfo && (
                <Typography variant="caption" color="text.secondary">
                  {radioInfo.cachedAt ? `Last ${radioInfo.cachedSource ?? 'set'}: ${radioInfo.cachedAt}` : 'Not known yet'}
                </Typography>
              )}
            </Stack>

            <Divider />

            <Stack spacing={1.5}>
              <Typography variant="subtitle2">
                Radio settings ({radioDiffResult.count} / {MAX_RADIO_CHANGES} changed)
              </Typography>
              {radioDiffResult.tooMany && (
                <Alert severity="error">At most {MAX_RADIO_CHANGES} radio fields can be changed at once.</Alert>
              )}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                {RADIO_FIELD_SPECS.map((spec) => {
                  const val = radioDraft[spec.key];
                  const errText = radioRangeErrors[spec.key];
                  if (spec.key === 'bw') {
                    return (
                      <Field key={spec.key} label={spec.label}>
                        <TextField
                          select
                          size="small"
                          value={val ?? ''}
                          disabled={adminState.radioDisabled || radioBusy}
                          sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 140 } }}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setRadioDraft({ ...radioDraft, bw: raw === '' ? undefined : Number(raw) });
                          }}
                        >
                          <MenuItem value="">—</MenuItem>
                          <MenuItem value={0}>0 (125 kHz)</MenuItem>
                          <MenuItem value={1}>1 (250 kHz)</MenuItem>
                          <MenuItem value={2}>2 (500 kHz)</MenuItem>
                        </TextField>
                      </Field>
                    );
                  }
                  if (spec.key === 'lbt') {
                    return (
                      <Field key={spec.key} label={spec.label}>
                        <TextField
                          select
                          size="small"
                          value={val ?? ''}
                          disabled={adminState.radioDisabled || radioBusy}
                          sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 120 } }}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setRadioDraft({ ...radioDraft, lbt: raw === '' ? undefined : Number(raw) });
                          }}
                        >
                          <MenuItem value="">—</MenuItem>
                          <MenuItem value={0}>0 (Off)</MenuItem>
                          <MenuItem value={1}>1 (On)</MenuItem>
                        </TextField>
                      </Field>
                    );
                  }
                  return (
                    <Field key={spec.key} label={spec.label}>
                      <TextField
                        size="small"
                        type="number"
                        value={val ?? ''}
                        disabled={adminState.radioDisabled || radioBusy}
                        error={Boolean(errText)}
                        helperText={errText}
                        sx={{ width: { xs: '100%', sm: 'auto' } }}
                        slotProps={{ htmlInput: { min: spec.min, max: spec.max } }}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          setRadioDraft({ ...radioDraft, [spec.key]: raw === '' ? undefined : Number(raw) });
                        }}
                      />
                    </Field>
                  );
                })}
              </Stack>
              <FormControlLabel
                control={
                  <Checkbox
                    size="small"
                    checked={radioAck}
                    disabled={adminState.radioDisabled || radioBusy}
                    onChange={(e) => setRadioAck(e.target.checked)}
                  />
                }
                label="The radio at the gate will be changed to match"
              />
              <Box>
                <Button
                  variant="contained"
                  disabled={!radioSubmitGate.allowed}
                  onClick={() => { void handleSaveRadio(); }}
                >
                  Save radio settings
                </Button>
              </Box>
            </Stack>

            <Divider />

            <Stack spacing={1.5}>
              <Typography variant="subtitle2">Advanced AT commands (max 8)</Typography>
              <TextField
                multiline
                fullWidth
                minRows={3}
                maxRows={8}
                placeholder={'AT+VER\nAT+SF?'}
                value={atText}
                disabled={adminState.radioDisabled || radioBusy}
                error={Boolean(atText.trim()) && !atValidation.valid}
                helperText={
                  atText.trim()
                    ? atValidation.listError ?? (atValidation.errors[0] ? `Line ${atValidation.errors[0].index + 1}: ${atValidation.errors[0].reason}` : `${atValidation.commands.length} valid command(s)`)
                    : 'Enter 1 to 8 RC-9 AT commands, one per line.'
                }
                onChange={(e) => setAtText(e.target.value)}
              />
              <FormControlLabel
                control={
                  <Checkbox
                    size="small"
                    checked={atAck}
                    disabled={adminState.radioDisabled || radioBusy}
                    onChange={(e) => setAtAck(e.target.checked)}
                  />
                }
                label="The radio at the gate will be changed to match"
              />
              <Box>
                <Button
                  variant="outlined"
                  disabled={!atSubmitGate.allowed}
                  onClick={() => { void handleRunAt(); }}
                >
                  Run AT commands
                </Button>
              </Box>
              {atResults && atResults.length > 0 && (
                <Box sx={{ width: '100%', overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Command</TableCell>
                        <TableCell>Reply</TableCell>
                        <TableCell>OK</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {atResults.map((row, idx) => (
                        <TableRow key={`${row.command}-${idx}`}>
                          <TableCell sx={{ fontFamily: 'monospace' }}>{row.command}</TableCell>
                          <TableCell sx={{ fontFamily: 'monospace', overflowWrap: 'anywhere' }}>{row.reply || '—'}</TableCell>
                          <TableCell>{row.ok ? 'Yes' : 'No'}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Box>
              )}
            </Stack>
                </Stack>
              </Paper>
            )}
          </Stack>
        )}

        {tab === 'ota' && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Typography variant="body2">
                Current firmware: <strong>{effectiveBridge.firmware || 'unknown'}</strong> · Board:{' '}
                <strong>{formatBoardVariant(effectiveBridge.boardVariant)}</strong>
              </Typography>
              <Tooltip title="Refresh releases & check for updates">
                <span>
                  <IconButton
                    size="small"
                    aria-label="Refresh releases and check for updates"
                    disabled={otaReleasesLoading || ghLoading || ghImporting}
                    onClick={() => {
                      void Promise.all([loadOtaData(), loadGithubLatest(true, false)]);
                    }}
                  >
                    {otaReleasesLoading || ghLoading
                      ? <CircularProgress size={16} />
                      : <RefreshIcon fontSize="small" />}
                  </IconButton>
                </span>
              </Tooltip>
            </Stack>

            {otaStatus && (
              <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-3)' }}>
                <Stack spacing={1}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                    <Typography variant="subtitle2">
                      OTA {otaStatus.version ?? '—'} ({formatBoardVariant(otaStatus.boardVariant)}): {otaStatus.state}
                    </Typography>
                    {otaActive && (
                      <Button
                        size="small"
                        color="error"
                        variant="outlined"
                        disabled={otaBusy}
                        onClick={() => { void handleAbortOta(); }}
                      >
                        Abort
                      </Button>
                    )}
                  </Stack>
                  <LinearProgress
                    variant="determinate"
                    value={Math.min(100, Math.max(0, otaStatus.percent))}
                  />
                  <Typography variant="caption" color="text.secondary">
                    {otaStatus.percent}% ({formatBytes(otaStatus.bytes)} / {formatBytes(otaStatus.total)})
                    {otaStatus.error ? ` · Error: ${otaStatus.error}` : ''}
                  </Typography>
                </Stack>
              </Paper>
            )}

            <Stack spacing={1.5}>
              <Typography variant="subtitle2">Available releases for {formatBoardVariant(effectiveBridge.boardVariant)}</Typography>
              {otaReleases && otaReleases.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  No firmware releases uploaded for {formatBoardVariant(effectiveBridge.boardVariant)}.
                </Typography>
              ) : (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
                  <Field label="Release">
                    <TextField
                      select
                      size="small"
                      value={selectedReleaseId}
                      disabled={otaReleasesLoading || otaBusy}
                      onChange={(e) => setSelectedReleaseId(e.target.value)}
                      sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 260 } }}
                    >
                      {(otaReleases ?? []).map((rel) => (
                        <MenuItem key={rel.id} value={rel.id}>
                          {rel.version} · {formatBoardVariant(rel.boardVariant)} ({formatBytes(rel.sizeBytes)})
                        </MenuItem>
                      ))}
                    </TextField>
                  </Field>
                  <Button
                    size="small"
                    variant="contained"
                    disabled={
                      !otaSupported
                      || adminState.writesDisabled
                      || otaBusy
                      || otaActive
                      || !selectedRelease
                      || selectedRelease.boardVariant !== effectiveBridge.boardVariant
                    }
                    onClick={() => { void handleStartOta(); }}
                  >
                    Install update
                  </Button>
                </Stack>
              )}
            </Stack>

            <Divider />

            <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-3)' }}>
              <Stack spacing={1.25}>
                <Typography variant="subtitle2">GitHub Releases</Typography>
                {ghLatest ? (
                  <Stack spacing={1}>
                    <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                      <Typography variant="body2">
                        Latest on GitHub:{' '}
                        <Link href={ghLatest.releaseUrl} target="_blank" rel="noopener noreferrer">
                          v{ghDisplayVersion}
                        </Link>
                        {ghLatest.publishedAt ? ` · ${new Date(ghLatest.publishedAt).toLocaleDateString()}` : ''}
                      </Typography>
                      {ghUpdateAvailable ? (
                        <Chip size="small" color="primary" label={`Newer than ${effectiveBridge.firmware}`} />
                      ) : effectiveBridge.firmware ? (
                        <Chip size="small" color="success" variant="outlined" label="Up to date" />
                      ) : null}
                    </Stack>
                    {ghVariant ? (
                      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                        {ghVariant.alreadyImported ? (
                          <>
                            <Chip size="small" color="success" variant="outlined" label="Pulled on server" />
                            {ghVariant.releaseId && (
                              <Button
                                size="small"
                                variant={selectedReleaseId === ghVariant.releaseId ? 'text' : 'outlined'}
                                disabled={selectedReleaseId === ghVariant.releaseId}
                                onClick={() => setSelectedReleaseId(ghVariant.releaseId!)}
                              >
                                {selectedReleaseId === ghVariant.releaseId
                                  ? `v${ghDisplayVersion} selected`
                                  : `Select v${ghDisplayVersion}`}
                              </Button>
                            )}
                          </>
                        ) : (
                          <Button
                            size="small"
                            variant="contained"
                            disabled={ghImporting || ghLoading}
                            onClick={() => { void handleImportGithubOta(); }}
                          >
                            {ghImporting ? 'Pulling…' : `Pull v${ghDisplayVersion} from GitHub`}
                          </Button>
                        )}
                        <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                          {ghVariant.filename} ({formatBytes(ghVariant.size)})
                        </Typography>
                      </Stack>
                    ) : (
                      <Typography variant="caption" color="text.secondary">
                        No asset for {formatBoardVariant(effectiveBridge.boardVariant)} in this release.
                      </Typography>
                    )}
                  </Stack>
                ) : (
                  <Typography variant="caption" color="text.secondary">
                    {ghLoading
                      ? 'Checking GitHub for the latest bridge firmware release…'
                      : 'GitHub release info unavailable. Click the refresh icon above to query GitHub.'}
                  </Typography>
                )}
              </Stack>
            </Paper>

            <Divider />

            <form onSubmit={handleUploadOtaRelease} autoComplete="off">
              <Stack spacing={1.5}>
                <Typography variant="subtitle2">Upload firmware release (.bin)</Typography>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
                  <Field label="Board variant">
                    <TextField
                      select
                      size="small"
                      value={uploadVariant}
                      disabled={uploadBusy}
                      onChange={(e) => setUploadVariant(e.target.value as BridgeBoardVariant)}
                      sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 170 } }}
                    >
                      <MenuItem value="p4-eth">ESP32-P4-ETH (p4-eth)</MenuItem>
                      <MenuItem value="p4-wifi6">ESP32-P4-NANO-WIFI6-DB (p4-wifi6)</MenuItem>
                      <MenuItem value="p4-nano">ESP32-P4-NANO (p4-nano)</MenuItem>
                    </TextField>
                  </Field>
                  <Field label="Version">
                    <TextField
                      size="small"
                      required
                      placeholder="1.10.0"
                      value={uploadVersion}
                      disabled={uploadBusy}
                      sx={{ width: { xs: '100%', sm: 'auto' } }}
                      onChange={(e) => setUploadVersion(e.target.value)}
                    />
                  </Field>
                  <Field label="Notes (optional)">
                    <TextField
                      size="small"
                      placeholder="Release notes"
                      value={uploadNotes}
                      disabled={uploadBusy}
                      sx={{ width: { xs: '100%', sm: 'auto' } }}
                      onChange={(e) => setUploadNotes(e.target.value)}
                    />
                  </Field>
                </Stack>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'center' }, flexWrap: 'wrap' }}>
                  <Button component="label" size="small" variant="outlined" disabled={uploadBusy}>
                    {uploadFile ? `${uploadFile.name} (${formatBytes(uploadFile.size)})` : 'Choose .bin file'}
                    <input
                      hidden
                      type="file"
                      accept=".bin,application/octet-stream"
                      onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                    />
                  </Button>
                  <Button
                    type="submit"
                    variant="outlined"
                    disabled={uploadBusy || !uploadFile || !uploadVersion.trim()}
                  >
                    {uploadBusy ? 'Uploading…' : 'Upload release'}
                  </Button>
                </Stack>
              </Stack>
            </form>
          </Stack>
        )}

        {tab === 'audit' && (
          <Stack spacing={1.5}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Button size="small" variant="outlined" disabled={auditLoading} onClick={() => { void loadAudit(); }}>
                Refresh audit log
              </Button>
              {auditLoading && <CircularProgress size={16} />}
            </Stack>
            {auditEvents && auditEvents.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                No audit events recorded for this bridge yet.
              </Typography>
            ) : (
              auditEvents && (
                <Box sx={{ width: '100%', overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Time</TableCell>
                        <TableCell>Action</TableCell>
                        <TableCell>Actor</TableCell>
                        <TableCell>Detail</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {auditEvents.map((ev) => (
                        <TableRow key={ev.id}>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{ev.createdAt}</TableCell>
                          <TableCell sx={{ fontFamily: 'monospace' }}>{ev.action}</TableCell>
                          <TableCell>{ev.actor || '—'}</TableCell>
                          <TableCell sx={{ fontFamily: 'monospace', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
                            {formatAuditDetail(ev.detail)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Box>
              )
            )}
            {auditNextBefore !== null && (
              <Box>
                <Button
                  size="small"
                  variant="text"
                  disabled={auditLoading}
                  onClick={() => { void loadAudit(auditNextBefore); }}
                >
                  Load older events
                </Button>
              </Box>
            )}
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}
