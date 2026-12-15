/**
 * @module web/ui/settings/BridgeProvisionDialog
 *
 * Multi-path Serial Bridge provisioning dialog (`Wave 5`, `Task 5.4`):
 *  - Provision over LAN (`PC-21` Local Setup Page handoff + inline `AC-3` claim)
 *  - Set up over USB-C (Web Serial UART0 via `web-serial-prov.ts`)
 *  - Set up over Bluetooth (`p4-wifi6` / `p4-nano` via `web-bluetooth.ts`)
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Radio,
  RadioGroup,
  Stack,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import type { BridgeBoardVariant, BridgeDeviceInfo, GithubBridgeOtaLatest } from '../types.ts';
import {
  errorText,
  fetchGithubBridgeAppBinary,
  fetchGithubMergedBridgeFirmware,
  getGithubLatestBridgeOta,
  getPendingBridgeStatus,
  type GateApi,
} from '../api.ts';
import { useBackLayer } from '../back.ts';
import { formatBoardVariant, formatClaimCode, formatKeySource } from '../lib/shared.ts';
import { Field } from '../panes/fields.tsx';
import {
  BridgeProvisioningError,
  buildLocalSetupHandoffUrl,
  type BridgeConfigurePayload,
  type BridgeConfigureResponse,
  type BridgeProvisionInfo,
} from '../bridge/provisioning.ts';

function isSec2LockError(err: unknown): boolean {
  const code = err instanceof BridgeProvisioningError
    ? err.code
    : (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && (code === 'auth_required' || code.startsWith('sec2_'));
}

function isChooserCancelled(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  const msg = String((err as { message?: unknown }).message ?? '').toLowerCase();
  if (name === 'NotFoundError' || name === 'AbortError') return true;
  return (
    msg.includes('user cancelled')
    || msg.includes('user canceled')
    || msg.includes('no port selected')
    || msg.includes('no device selected')
  );
}
import {
  isWebSerialSupported,
  openBridgeSerialProvisioner,
  requestBridgeSerialPort,
} from '../bridge/web-serial-prov.ts';
import {
  flashEsp32P4OverWebSerial,
  type BridgeFlashMode,
} from '../bridge/web-flasher.ts';
import {
  connectBridgeBluetooth,
  isWebBluetoothSupported,
  requestBridgeBluetoothDevice,
  type BleOtaProgress,
} from '../bridge/web-bluetooth.ts';

interface BridgeProvisionDialogProps {
  open: boolean;
  onClose: () => void;
  gatePhone?: string;
  gapi: GateApi;
  bridgeUrl?: string | null;
  onClaimed?: (bridge: BridgeDeviceInfo, assigned: boolean) => void;
}

interface ConfigDraft {
  serverUrl: string;
  hostname: string;
  ethUseStatic: boolean;
  ethIp: string;
  ethNetmask: string;
  ethGateway: string;
  ethDns: string;
  wifiSsid: string;
  wifiPass: string;
  wifiClear: boolean;
}

function makeInitialDraft(info: BridgeProvisionInfo, defaultBridgeUrl?: string | null): ConfigDraft {
  return {
    serverUrl: defaultBridgeUrl?.trim() || info.server.url || '',
    hostname: info.network.hostname || '',
    ethUseStatic: info.network.ipv4Mode === 'static',
    ethIp: '',
    ethNetmask: '',
    ethGateway: '',
    ethDns: '',
    wifiSsid: '',
    wifiPass: '',
    wifiClear: false,
  };
}

function buildPayloadFromDraft(draft: ConfigDraft, hasWifi: boolean): BridgeConfigurePayload {
  const payload: BridgeConfigurePayload = {};
  if (draft.serverUrl.trim()) payload.serverUrl = draft.serverUrl.trim();
  if (draft.hostname.trim()) payload.hostname = draft.hostname.trim();
  payload.ethUseStatic = draft.ethUseStatic;
  if (draft.ethUseStatic) {
    if (draft.ethIp.trim()) payload.ethIp = draft.ethIp.trim();
    if (draft.ethNetmask.trim()) payload.ethNetmask = draft.ethNetmask.trim();
    if (draft.ethGateway.trim()) payload.ethGateway = draft.ethGateway.trim();
    if (draft.ethDns.trim()) payload.ethDns = draft.ethDns.trim();
  }
  if (hasWifi) {
    if (draft.wifiClear) {
      payload.wifiClear = true;
    } else if (draft.wifiSsid.trim()) {
      payload.wifiSsid = draft.wifiSsid.trim();
      if (draft.wifiPass) payload.wifiPass = draft.wifiPass;
    }
  }
  return payload;
}

function hasConfigChanges(draft: ConfigDraft, info: BridgeProvisionInfo, hasWifi: boolean): boolean {
  const currentServerUrl = (info.server.url || '').trim();
  const nextServerUrl = draft.serverUrl.trim();
  if (!currentServerUrl || nextServerUrl !== currentServerUrl) return true;
  if (draft.hostname.trim() !== (info.network.hostname || '').trim()) return true;
  if (draft.ethUseStatic !== (info.network.ipv4Mode === 'static')) return true;
  if (draft.ethUseStatic && (
    draft.ethIp.trim() !== ''
    || draft.ethNetmask.trim() !== ''
    || draft.ethGateway.trim() !== ''
    || draft.ethDns.trim() !== ''
  )) {
    return true;
  }
  if (hasWifi && (draft.wifiClear || draft.wifiSsid.trim() !== '' || draft.wifiPass !== '')) {
    return true;
  }
  return false;
}

function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new DOMException('Operation aborted.', 'AbortError'));
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Operation aborted.', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function BridgeInfoSummary({ info }: { info: BridgeProvisionInfo }) {
  return (
    <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-surface-low)' }}>
      <Stack spacing={0.75}>
        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography variant="subtitle2" sx={{ fontFamily: 'monospace', fontWeight: 700, overflowWrap: 'anywhere' }}>
            {info.deviceId}
          </Typography>
          <Chip size="small" variant="outlined" label={formatBoardVariant(info.boardVariant)} />
          <Chip
            size="small"
            variant="outlined"
            color={info.keySource === 'ecdsa_efuse' ? 'primary' : 'default'}
            label={formatKeySource(info.keySource)}
          />
          <Chip
            size="small"
            color={info.linked ? 'success' : 'default'}
            variant={info.linked ? 'filled' : 'outlined'}
            label={info.linked ? 'Linked' : 'Unlinked'}
          />
          <Chip
            size="small"
            variant="outlined"
            color={info.serialReady ? 'success' : 'warning'}
            label={info.serialReady ? 'Serial ready' : 'Serial not ready'}
          />
        </Stack>
        <Typography variant="caption" color="text.secondary">
          Firmware: {info.firmware || 'unknown'}
          {info.chipRev ? ` · Chip rev: ${info.chipRev}` : ''}
          {` · Network: ${info.network.link} (${info.network.ipv4Mode})`}
          {info.network.hostname ? ` · Host: ${info.network.hostname}` : ''}
          {` · Server: ${info.server.stage} (${info.server.state})`}
        </Typography>
        {!info.linked && info.claimCode && (
          <Typography variant="caption" sx={{ fontFamily: 'monospace', fontWeight: 600 }}>
            Claim code: {info.claimCode}
          </Typography>
        )}
      </Stack>
    </Paper>
  );
}

type Feedback = { severity: 'success' | 'error' | 'info' | 'warning'; text: string };

interface CarrierConnection {
  info: BridgeProvisionInfo;
  refresh?: () => Promise<BridgeProvisionInfo>;
  authenticateSec2?: (username: string, password: string) => Promise<void>;
  identify: () => Promise<{ ok: true }>;
  configure: (payload: BridgeConfigurePayload, currentInfo: BridgeProvisionInfo) => Promise<BridgeConfigureResponse>;
  flashOta?: (
    bytes: Uint8Array,
    boardVariant: string,
    onProgress?: (p: BleOtaProgress) => void,
    opts?: { signal?: AbortSignal },
  ) => Promise<void>;
  abortOta?: () => Promise<{ ok: true }>;
  close: () => Promise<void>;
}

interface CarrierProvisionSectionProps {
  visible: boolean;
  open: boolean;
  openRef: RefObject<boolean>;
  supported: boolean;
  unsupportedMessage: ReactNode;
  intro?: ReactNode;
  connectLabel: string;
  reconnectLabel: string;
  carrierLabel: string;
  gatePhone?: string;
  bridgeUrl?: string | null;
  onFeedback: (feedback: Feedback | null) => void;
  submitClaim: (deviceId: string, name: string, claimCode: string, assign: boolean) => Promise<BridgeDeviceInfo>;
  onClaimed?: (bridge: BridgeDeviceInfo, assigned: boolean) => void;
  startConnect: () => (isStale: () => boolean) => Promise<CarrierConnection | null>;
}

function ConfigFields({
  draft,
  setDraft,
  hasWifi,
  busy,
}: {
  draft: ConfigDraft;
  setDraft: (next: ConfigDraft) => void;
  hasWifi: boolean;
  busy: boolean;
}) {
  return (
    <Stack spacing={1.5}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
        <Field label="Server WebSocket URL">
          <TextField
            size="small"
            value={draft.serverUrl}
            disabled={busy}
            placeholder="wss://example.com/bridge/ws"
            sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: 280 } }}
            onChange={(e) => setDraft({ ...draft, serverUrl: e.target.value })}
          />
        </Field>
        <Field label="Hostname">
          <TextField
            size="small"
            value={draft.hostname}
            disabled={busy}
            placeholder="dks-bridge-01"
            sx={{ width: { xs: '100%', sm: 'auto' } }}
            onChange={(e) => setDraft({ ...draft, hostname: e.target.value })}
          />
        </Field>
      </Stack>

      <FormControlLabel
        control={
          <Checkbox
            size="small"
            checked={draft.ethUseStatic}
            disabled={busy}
            onChange={(e) => setDraft({ ...draft, ethUseStatic: e.target.checked })}
          />
        }
        label="Use static IPv4 on Ethernet"
      />

      {draft.ethUseStatic && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Field label="IP address">
            <TextField size="small" value={draft.ethIp} disabled={busy} placeholder="192.168.1.50"
              sx={{ width: { xs: '100%', sm: 'auto' } }}
              onChange={(e) => setDraft({ ...draft, ethIp: e.target.value })} />
          </Field>
          <Field label="Netmask">
            <TextField size="small" value={draft.ethNetmask} disabled={busy} placeholder="255.255.255.0"
              sx={{ width: { xs: '100%', sm: 'auto' } }}
              onChange={(e) => setDraft({ ...draft, ethNetmask: e.target.value })} />
          </Field>
          <Field label="Gateway">
            <TextField size="small" value={draft.ethGateway} disabled={busy} placeholder="192.168.1.1"
              sx={{ width: { xs: '100%', sm: 'auto' } }}
              onChange={(e) => setDraft({ ...draft, ethGateway: e.target.value })} />
          </Field>
          <Field label="DNS">
            <TextField size="small" value={draft.ethDns} disabled={busy} placeholder="1.1.1.1"
              sx={{ width: { xs: '100%', sm: 'auto' } }}
              onChange={(e) => setDraft({ ...draft, ethDns: e.target.value })} />
          </Field>
        </Stack>
      )}

      {hasWifi && (
        <Stack spacing={1.25}>
          <Typography variant="subtitle2">Wi-Fi (`p4-wifi6` / `p4-nano`)</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <Field label="Wi-Fi SSID">
              <TextField
                size="small"
                value={draft.wifiSsid}
                disabled={busy || draft.wifiClear}
                placeholder="Site-WiFi"
                sx={{ width: { xs: '100%', sm: 'auto' } }}
                onChange={(e) => setDraft({ ...draft, wifiSsid: e.target.value })}
              />
            </Field>
            <Field label="Wi-Fi password">
              <TextField
                size="small"
                type="password"
                value={draft.wifiPass}
                disabled={busy || draft.wifiClear}
                placeholder="8–63 characters"
                sx={{ width: { xs: '100%', sm: 'auto' } }}
                onChange={(e) => setDraft({ ...draft, wifiPass: e.target.value })}
              />
            </Field>
          </Stack>
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={draft.wifiClear}
                disabled={busy}
                onChange={(e) => setDraft({ ...draft, wifiClear: e.target.checked })}
              />
            }
            label="Clear saved Wi-Fi credentials"
          />
        </Stack>
      )}
    </Stack>
  );
}

function CarrierProvisionSection({
  visible,
  open,
  openRef,
  supported,
  unsupportedMessage,
  intro,
  connectLabel,
  reconnectLabel,
  carrierLabel,
  gatePhone,
  bridgeUrl,
  onFeedback,
  submitClaim,
  onClaimed,
  startConnect,
}: CarrierProvisionSectionProps) {
  const connRef = useRef<CarrierConnection | null>(null);
  const genRef = useRef(0);
  const pollAbortRef = useRef<AbortController | null>(null);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<BridgeProvisionInfo | null>(null);
  const [draft, setDraft] = useState<ConfigDraft | null>(null);
  const [lastSavedPayloadJson, setLastSavedPayloadJson] = useState<string | null>(null);
  const [restartMsg, setRestartMsg] = useState('');
  const [claimName, setClaimName] = useState('');
  const [claimCode, setClaimCode] = useState('');
  const [assign, setAssign] = useState(false);
  const [sec2Unlocked, setSec2Unlocked] = useState(false);
  const [sec2User, setSec2User] = useState('');
  const [sec2Pass, setSec2Pass] = useState('');

  // BLE OTA state
  const otaAbortRef = useRef<AbortController | null>(null);
  const [otaSource, setOtaSource] = useState<'github' | 'local'>('github');
  const [otaLocalFile, setOtaLocalFile] = useState<File | null>(null);
  const [otaBusy, setOtaBusy] = useState(false);
  const [otaStage, setOtaStage] = useState('');
  const [otaProgress, setOtaProgress] = useState<BleOtaProgress | null>(null);

  const closeConnection = useCallback(async () => {
    otaAbortRef.current?.abort();
    otaAbortRef.current = null;
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
    const conn = connRef.current;
    connRef.current = null;
    setConnected(false);
    setInfo(null);
    setDraft(null);
    setLastSavedPayloadJson(null);
    setRestartMsg('');
    setClaimCode('');
    setSec2Unlocked(false);
    setSec2User('');
    setSec2Pass('');
    setOtaBusy(false);
    setOtaStage('');
    setOtaProgress(null);
    setOtaLocalFile(null);
    if (conn) await conn.close().catch(() => {});
  }, []);

  useEffect(() => {
    if (!open) {
      genRef.current += 1;
      setBusy(false);
      void closeConnection();
    }
    return () => {
      genRef.current += 1;
      void closeConnection();
    };
  }, [open, closeConnection]);

  // CRITICAL: startConnect() MUST be called synchronously inside the click handler (zero await before it).
  const handleConnect = () => {
    onFeedback(null);
    setRestartMsg('');
    const gen = ++genRef.current;
    const isStale = () => !openRef.current || gen !== genRef.current;
    const finishConnect = startConnect();
    setBusy(true);
    void (async () => {
      try {
        await closeConnection();
        if (isStale()) return;
        const conn = await finishConnect(isStale);
        if (!conn || isStale()) {
          if (conn) await conn.close().catch(() => {});
          return;
        }
        connRef.current = conn;
        setConnected(true);
        setInfo(conn.info);
        setDraft(makeInitialDraft(conn.info, bridgeUrl));
        setLastSavedPayloadJson(null);
        setClaimName((prev) => prev || (gatePhone ? `Bridge ${gatePhone}` : 'Main Gate Bridge'));
        setClaimCode(conn.info.claimCode ? formatClaimCode(conn.info.claimCode) : '');
      } catch (err) {
        if (!isStale()) {
          await closeConnection();
          if (!isChooserCancelled(err)) {
            onFeedback({ severity: 'error', text: errorText(err) });
          }
        }
      } finally {
        if (!isStale()) {
          setBusy(false);
        }
      }
    })();
  };

  const handleRefresh = async () => {
    const conn = connRef.current;
    if (!conn?.refresh) return;
    const gen = genRef.current;
    setBusy(true);
    onFeedback(null);
    try {
      const nextInfo = await conn.refresh();
      if (!openRef.current || gen !== genRef.current) return;
      conn.info = nextInfo;
      setInfo(nextInfo);
      setDraft(makeInitialDraft(nextInfo, bridgeUrl));
      setLastSavedPayloadJson(null);
      if (nextInfo.claimCode) {
        setClaimCode(formatClaimCode(nextInfo.claimCode));
      }
    } catch (err) {
      if (openRef.current && gen === genRef.current) {
        if (isSec2LockError(err)) setSec2Unlocked(false);
        onFeedback({ severity: 'error', text: errorText(err) });
      }
    } finally {
      if (openRef.current && gen === genRef.current) {
        setBusy(false);
      }
    }
  };

  const handleBlink = async () => {
    const conn = connRef.current;
    if (!conn) return;
    const gen = genRef.current;
    setBusy(true);
    onFeedback(null);
    try {
      await conn.identify();
      if (openRef.current && gen === genRef.current) {
        onFeedback({ severity: 'success', text: `Identify LED blink sent over ${carrierLabel}.` });
      }
    } catch (err) {
      if (openRef.current && gen === genRef.current) {
        if (isSec2LockError(err)) setSec2Unlocked(false);
        onFeedback({ severity: 'error', text: errorText(err) });
      }
    } finally {
      if (openRef.current && gen === genRef.current) {
        setBusy(false);
      }
    }
  };

  const handleSec2Unlock = async (event: FormEvent) => {
    event.preventDefault();
    const conn = connRef.current;
    if (!conn?.authenticateSec2) return;
    const gen = genRef.current;
    setBusy(true);
    onFeedback(null);
    try {
      await conn.authenticateSec2(sec2User.trim(), sec2Pass);
      if (!openRef.current || gen !== genRef.current) return;
      setSec2Unlocked(true);
      setSec2Pass('');
      onFeedback({ severity: 'success', text: `Security 2 session unlocked over ${carrierLabel}.` });
    } catch (err) {
      if (openRef.current && gen === genRef.current) {
        onFeedback({ severity: 'error', text: errorText(err) });
      }
    } finally {
      if (openRef.current && gen === genRef.current) {
        setBusy(false);
      }
    }
  };

  const handleConfigure = async (event: FormEvent) => {
    event.preventDefault();
    const conn = connRef.current;
    if (!conn || !info || !draft) return;
    const gen = genRef.current;
    setBusy(true);
    onFeedback(null);
    setRestartMsg('');
    try {
      const hasWifi = info.features.includes('wifi');
      const payload = buildPayloadFromDraft(draft, hasWifi);
      const reply = await conn.configure(payload, info);
      if (!openRef.current || gen !== genRef.current) return;
      setLastSavedPayloadJson(JSON.stringify(payload));
      if (reply.restart) {
        setRestartMsg('The bridge restarts to apply the change.');
      }
      onFeedback({ severity: 'success', text: `Saved bridge settings over ${carrierLabel}.` });
    } catch (err) {
      if (openRef.current && gen === genRef.current) {
        if (isSec2LockError(err)) setSec2Unlocked(false);
        onFeedback({ severity: 'error', text: errorText(err) });
      }
    } finally {
      if (openRef.current && gen === genRef.current) {
        setBusy(false);
      }
    }
  };

  const needsConfigure = useMemo(() => {
    if (!info || !draft) return false;
    const hasWifi = info.features.includes('wifi');
    const payload = buildPayloadFromDraft(draft, hasWifi);
    if (lastSavedPayloadJson !== null && lastSavedPayloadJson === JSON.stringify(payload)) {
      return false;
    }
    return hasConfigChanges(draft, info, hasWifi);
  }, [info, draft, lastSavedPayloadJson]);

  const pollUntilReady = async (
    phone: string,
    deviceId: string,
    maxWaitMs: number,
    checkImmediately: boolean,
    signal: AbortSignal,
    isStale: () => boolean,
  ): Promise<'ready' | 'already_registered' | 'timeout' | 'aborted'> => {
    const startedAt = Date.now();
    if (checkImmediately) {
      try {
        const status = await getPendingBridgeStatus(phone, deviceId);
        if (isStale() || signal.aborted) return 'aborted';
        if (status.ready) return 'ready';
        if (status.alreadyRegistered) return 'already_registered';
      } catch {
        if (isStale() || signal.aborted) return 'aborted';
      }
      onFeedback({ severity: 'info', text: 'Waiting for bridge to connect to server… (0s)' });
    }

    while (Date.now() - startedAt < maxWaitMs) {
      try {
        await waitAbortable(2000, signal);
      } catch {
        return 'aborted';
      }
      if (isStale() || signal.aborted) return 'aborted';
      const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      onFeedback({ severity: 'info', text: `Waiting for bridge to connect to server… (${elapsedSec}s)` });
      try {
        const status = await getPendingBridgeStatus(phone, deviceId);
        if (isStale() || signal.aborted) return 'aborted';
        if (status.ready) return 'ready';
        if (status.alreadyRegistered) return 'already_registered';
      } catch {
        if (isStale() || signal.aborted) return 'aborted';
      }
    }
    return 'timeout';
  };

  const handleSaveAndClaim = async () => {
    const conn = connRef.current;
    if (!info || !draft || !claimName.trim() || !claimCode.trim()) return;
    const gen = genRef.current;
    const isStale = () => !openRef.current || gen !== genRef.current;
    pollAbortRef.current?.abort();
    const controller = new AbortController();
    pollAbortRef.current = controller;

    setBusy(true);
    onFeedback(null);
    setRestartMsg('');

    try {
      const hasWifi = info.features.includes('wifi');
      const shouldConfigure = needsConfigure;

      if (shouldConfigure) {
        if (!conn) {
          onFeedback({ severity: 'error', text: 'Not connected to the bridge.' });
          return;
        }
        const payload = buildPayloadFromDraft(draft, hasWifi);
        await conn.configure(payload, info);
        if (isStale() || controller.signal.aborted) return;
        setLastSavedPayloadJson(JSON.stringify(payload));
        onFeedback({
          severity: 'info',
          text: 'Saved settings — waiting for bridge to restart and connect to server...',
        });
      }

      if (gatePhone) {
        const maxWaitSec = shouldConfigure ? 45 : 30;
        const pollResult = await pollUntilReady(
          gatePhone,
          info.deviceId,
          maxWaitSec * 1000,
          !shouldConfigure,
          controller.signal,
          isStale,
        );
        if (pollResult === 'aborted' || isStale() || controller.signal.aborted) return;
        if (pollResult === 'already_registered') {
          onFeedback({
            severity: 'warning',
            text: 'This bridge is already registered to a gate.',
          });
          return;
        }
        if (pollResult === 'timeout') {
          onFeedback({
            severity: 'warning',
            text: `Bridge did not connect to the server within ${maxWaitSec}s — check Wi-Fi/Ethernet and click Claim again once it's online.`,
          });
          return;
        }
      }

      if (isStale() || controller.signal.aborted) return;
      const created = await submitClaim(info.deviceId, claimName, claimCode, assign);
      if (isStale() || controller.signal.aborted) return;
      onFeedback({
        severity: 'success',
        text: assign
          ? `Registered bridge "${created.name}" and switched gate to Serial Bridge.`
          : `Registered bridge "${created.name}".`,
      });
      onClaimed?.(created, assign);
    } catch (err) {
      if (!isStale() && !controller.signal.aborted) {
        if (isSec2LockError(err)) setSec2Unlocked(false);
        onFeedback({ severity: 'error', text: errorText(err) });
      }
    } finally {
      if (pollAbortRef.current === controller) {
        pollAbortRef.current = null;
      }
      if (!isStale()) {
        setBusy(false);
      }
    }
  };

  const handleBleOta = () => {
    const conn = connRef.current;
    if (!conn?.flashOta || !info || otaBusy || busy) return;
    if (otaSource === 'github' && !gatePhone) {
      onFeedback({ severity: 'error', text: 'Select a local .bin file when no gate is selected.' });
      return;
    }
    if (otaSource === 'local' && !otaLocalFile) {
      onFeedback({ severity: 'error', text: 'Select a local .bin firmware file first.' });
      return;
    }

    const gen = genRef.current;
    const isStale = () => !openRef.current || gen !== genRef.current;
    const controller = new AbortController();
    otaAbortRef.current = controller;

    void (async () => {
      setOtaBusy(true);
      setOtaProgress(null);
      setOtaStage(otaSource === 'github' ? 'Downloading firmware from GitHub...' : 'Reading local firmware file...');
      onFeedback(null);

      try {
        let bytes: Uint8Array;
        let label = '';
        if (otaSource === 'github') {
          const fetched = await fetchGithubBridgeAppBinary(gatePhone!, info.boardVariant);
          if (isStale() || controller.signal.aborted) return;
          bytes = fetched.bytes;
          label = fetched.version ? `${fetched.filename} (${fetched.version})` : fetched.filename;
        } else {
          bytes = new Uint8Array(await otaLocalFile!.arrayBuffer());
          if (isStale() || controller.signal.aborted) return;
          label = otaLocalFile!.name;
        }

        setOtaStage(`Streaming ${label} over Bluetooth...`);
        await conn.flashOta!(
          bytes,
          info.boardVariant,
          (p) => {
            if (!isStale()) setOtaProgress(p);
          },
          { signal: controller.signal },
        );
        if (isStale()) return;
        setOtaStage('Complete — bridge is restarting with new firmware.');
        onFeedback({
          severity: 'success',
          text: `Bluetooth firmware update (${label}) installed. The bridge is restarting.`,
        });
      } catch (err) {
        if (isStale()) return;
        if (controller.signal.aborted || (err as { name?: string } | null)?.name === 'AbortError') {
          setOtaStage('Aborted.');
          onFeedback({ severity: 'info', text: 'Bluetooth firmware update aborted.' });
        } else {
          if (isSec2LockError(err)) setSec2Unlocked(false);
          setOtaStage('');
          onFeedback({ severity: 'error', text: errorText(err) });
        }
      } finally {
        if (otaAbortRef.current === controller) {
          otaAbortRef.current = null;
        }
        if (!isStale()) {
          setOtaBusy(false);
        }
      }
    })();
  };

  const handleAbortBleOta = () => {
    otaAbortRef.current?.abort();
    void connRef.current?.abortOta?.().catch(() => {});
  };

  return (
    <Stack spacing={2} sx={{ display: visible ? 'flex' : 'none' }}>
      {intro}

      {!supported ? (
        <Alert severity="info">{unsupportedMessage}</Alert>
      ) : (
        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Button
            variant="contained"
            disabled={busy || otaBusy}
            startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}
            onClick={handleConnect}
          >
            {connected ? reconnectLabel : connectLabel}
          </Button>
          {connected && (
            <>
              {connRef.current?.refresh && (
                <Button variant="outlined" disabled={busy || otaBusy} onClick={() => { void handleRefresh(); }}>
                  Refresh info
                </Button>
              )}
              {info?.features.includes('identify_led') && (!info.sec2Required || sec2Unlocked) && (
                <Button variant="outlined" disabled={busy || otaBusy} onClick={() => { void handleBlink(); }}>
                  Blink
                </Button>
              )}
              <Button variant="text" disabled={busy || otaBusy} onClick={() => { void closeConnection(); }}>
                Disconnect
              </Button>
            </>
          )}
        </Stack>
      )}

      {restartMsg && <Alert severity="info">{restartMsg}</Alert>}

      {info && (
        <Stack spacing={2}>
          <BridgeInfoSummary info={info} />
          {info.sec2Required && !sec2Unlocked ? (
            connRef.current?.authenticateSec2 ? (
              <form onSubmit={handleSec2Unlock} autoComplete="off">
                <Stack spacing={1.5}>
                  <Alert severity="info">
                    This bridge is already linked. Enter a one-time local sign-in grant or offline break-glass
                    credential to unlock Security 2 over {carrierLabel}.
                  </Alert>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
                    <Field label="Local username">
                      <TextField
                        size="small"
                        value={sec2User}
                        required
                        disabled={busy}
                        sx={{ width: { xs: '100%', sm: 'auto' } }}
                        onChange={(e) => setSec2User(e.target.value)}
                      />
                    </Field>
                    <Field label="Password / secret">
                      <TextField
                        size="small"
                        type="password"
                        value={sec2Pass}
                        required
                        disabled={busy}
                        sx={{ width: { xs: '100%', sm: 'auto' } }}
                        onChange={(e) => setSec2Pass(e.target.value)}
                      />
                    </Field>
                    <Button
                      type="submit"
                      variant="contained"
                      disabled={busy || !sec2User.trim() || !sec2Pass}
                    >
                      Unlock with Security 2
                    </Button>
                  </Stack>
                </Stack>
              </form>
            ) : (
              <Alert severity="warning">
                This bridge is already linked and requires a Security 2 local credential or one-time grant to
                change settings over {carrierLabel}. Use <strong>Provision over LAN</strong> (`http://&lt;host&gt;/`
                with Security 2) or USB-C console/Web Serial.
              </Alert>
            )
          ) : (
            draft && (
              <>
                <form onSubmit={handleConfigure} autoComplete="off">
                  <Stack spacing={1.5}>
                    <ConfigFields
                      draft={draft}
                      setDraft={setDraft}
                      hasWifi={info.features.includes('wifi')}
                      busy={busy}
                    />
                    <Box>
                      <Button type="submit" variant="contained" disabled={busy}>
                        Save bridge settings
                      </Button>
                    </Box>
                  </Stack>
                </form>

                {!info.linked && (
                  <>
                    <Divider />
                    <Stack spacing={1.5}>
                      <Typography variant="subtitle2">One-click claim to this gate</Typography>
                      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
                        <Field label="Name">
                          <TextField
                            size="small"
                            value={claimName}
                            required
                            disabled={busy}
                            placeholder="Main Gate Bridge"
                            sx={{ width: { xs: '100%', sm: 'auto' } }}
                            slotProps={{ htmlInput: { maxLength: 64 } }}
                            onChange={(e) => setClaimName(e.target.value)}
                          />
                        </Field>
                        <Field label="Claim code">
                          <TextField
                            size="small"
                            value={claimCode}
                            required
                            disabled={busy}
                            placeholder="XXXX-XXXX"
                            sx={{ width: { xs: '100%', sm: 'auto' } }}
                            slotProps={{ htmlInput: { maxLength: 9 } }}
                            onChange={(e) => setClaimCode(formatClaimCode(e.target.value))}
                          />
                        </Field>
                        <Button
                          variant="contained"
                          disabled={busy || !claimName.trim() || !claimCode.trim()}
                          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}
                          onClick={() => { void handleSaveAndClaim(); }}
                        >
                          {needsConfigure ? 'Save & Claim' : 'Claim bridge'}
                        </Button>
                      </Stack>
                      <FormControlLabel
                        control={
                          <Checkbox
                            size="small"
                            checked={assign}
                            disabled={busy}
                            onChange={(e) => setAssign(e.target.checked)}
                          />
                        }
                        label="Switch gate to Serial Bridge after claiming"
                      />
                    </Stack>
                  </>
                )}

                {connRef.current?.flashOta && (
                  <>
                    <Divider />
                    <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-surface-low)' }}>
                      <Stack spacing={1.25}>
                        <Typography variant="subtitle2">Bluetooth Firmware Update (BLE OTA)</Typography>
                        <RadioGroup
                          value={otaSource}
                          onChange={(e) => setOtaSource(e.target.value as 'github' | 'local')}
                        >
                          <FormControlLabel
                            value="github"
                            disabled={otaBusy || busy || !gatePhone}
                            control={<Radio size="small" />}
                            label={
                              gatePhone
                                ? `Latest from GitHub (${info.boardVariant})`
                                : 'Latest from GitHub (open from a gate to fetch)'
                            }
                          />
                          <FormControlLabel
                            value="local"
                            disabled={otaBusy || busy}
                            control={<Radio size="small" />}
                            label="Local app .bin file"
                          />
                        </RadioGroup>

                        {otaSource === 'local' && (
                          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'center' } }}>
                            <Button
                              variant="outlined"
                              component="label"
                              size="small"
                              disabled={otaBusy || busy}
                            >
                              Choose .bin
                              <input
                                type="file"
                                hidden
                                accept=".bin,application/octet-stream"
                                onChange={(e) => {
                                  const file = e.target.files?.[0] ?? null;
                                  setOtaLocalFile(file);
                                }}
                              />
                            </Button>
                            <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                              {otaLocalFile
                                ? `${otaLocalFile.name} (${(otaLocalFile.size / 1024).toFixed(0)} KB)`
                                : 'No file selected'}
                            </Typography>
                          </Stack>
                        )}

                        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                          <Button
                            variant="contained"
                            disabled={
                              otaBusy
                              || busy
                              || (otaSource === 'github' && !gatePhone)
                              || (otaSource === 'local' && !otaLocalFile)
                            }
                            startIcon={otaBusy ? <CircularProgress size={16} color="inherit" /> : undefined}
                            onClick={handleBleOta}
                          >
                            {otaBusy ? 'Installing...' : 'Install over Bluetooth'}
                          </Button>
                          {otaBusy && (
                            <Button variant="outlined" color="error" onClick={handleAbortBleOta}>
                              Abort
                            </Button>
                          )}
                        </Stack>

                        {(otaBusy || otaStage || otaProgress) && (
                          <Stack spacing={0.75}>
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}>
                              <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                                {otaStage || 'Updating...'}
                              </Typography>
                              {otaProgress && (
                                <Typography variant="caption" sx={{ fontFamily: 'monospace', fontWeight: 600 }}>
                                  {otaProgress.percent}% · {(otaProgress.bytes / 1024).toFixed(0)} / {(otaProgress.total / 1024).toFixed(0)} KB · {otaProgress.kbps.toFixed(1)} KB/s
                                </Typography>
                              )}
                            </Stack>
                            <LinearProgress
                              variant={otaProgress ? 'determinate' : 'indeterminate'}
                              value={otaProgress ? otaProgress.percent : undefined}
                            />
                          </Stack>
                        )}
                      </Stack>
                    </Paper>
                  </>
                )}
              </>
            )
          )}
        </Stack>
      )}
    </Stack>
  );
}

const BOARD_VARIANT_OPTIONS: { value: BridgeBoardVariant; label: string }[] = [
  { value: 'p4-eth', label: 'ESP32-P4-ETH (p4-eth)' },
  { value: 'p4-wifi6', label: 'ESP32-P4-NANO-WIFI6-DB (p4-wifi6)' },
  { value: 'p4-nano', label: 'ESP32-P4-NANO (p4-nano)' },
];

function FlashBlankBoardSection({
  visible,
  open,
  supported,
  gatePhone,
  bridgeUrl,
  onFeedback,
  onSwitchToUsbProv,
}: {
  visible: boolean;
  open: boolean;
  supported: boolean;
  gatePhone?: string;
  bridgeUrl?: string | null;
  onFeedback: (feedback: Feedback | null) => void;
  onSwitchToUsbProv: () => void;
}) {
  const [flashMode, setFlashMode] = useState<BridgeFlashMode>('merged');
  const [variant, setVariant] = useState<BridgeBoardVariant>('p4-eth');
  const [source, setSource] = useState<'github' | 'local'>('github');
  const [eraseAll, setEraseAll] = useState(false);
  const [manualBootMode, setManualBootMode] = useState(false);
  const [autoConfigureServer, setAutoConfigureServer] = useState(true);
  const [localFile, setLocalFile] = useState<File | null>(null);

  const [ghLatest, setGhLatest] = useState<GithubBridgeOtaLatest | null>(null);
  const [ghLoading, setGhLoading] = useState(false);
  const [ghError, setGhError] = useState('');

  const [flashing, setFlashing] = useState(false);
  const [stage, setStage] = useState('');
  const [progress, setProgress] = useState<{ written: number; total: number } | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [flashedResult, setFlashedResult] = useState<{ chip: string; mac?: string } | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const loadGithubLatest = useCallback(async (refresh = false) => {
    setGhLoading(true);
    setGhError('');
    try {
      const latest = await getGithubLatestBridgeOta(refresh);
      setGhLatest(latest);
    } catch (err) {
      setGhError(errorText(err));
    } finally {
      setGhLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      setFlashing(false);
      setStage('');
      setProgress(null);
      setLogs([]);
      setFlashedResult(null);
    }
  }, [open]);

  useEffect(() => {
    if (open && visible && source === 'github' && !ghLatest && !ghLoading && !ghError) {
      void loadGithubLatest(false);
    }
  }, [open, visible, source, ghLatest, ghLoading, ghError, loadGithubLatest]);

  const appendLog = useCallback((line: string) => {
    setLogs((prev) => (prev.length >= 250 ? [...prev.slice(-249), line] : [...prev, line]));
  }, []);

  const handleFlash = () => {
    if (!supported || flashing) return;
    if (flashMode === 'app' && source === 'github' && !gatePhone) {
      onFeedback({ severity: 'error', text: 'Select a local .bin file when no gate is selected.' });
      return;
    }
    if (source === 'local' && !localFile) {
      onFeedback({
        severity: 'error',
        text: flashMode === 'app'
          ? 'Select a local app .bin file first.'
          : 'Select a local *-merged.bin file first.',
      });
      return;
    }

    // CRITICAL: Call requestBridgeSerialPort() synchronously inside the click handler to preserve user gesture.
    const portPromise = requestBridgeSerialPort();
    const controller = new AbortController();
    abortRef.current = controller;

    void (async () => {
      setFlashing(true);
      setFlashedResult(null);
      setProgress(null);
      setLogs([]);
      setStage('Waiting for USB-C port selection...');
      onFeedback(null);

      try {
        const port = await portPromise;
        if (controller.signal.aborted) return;

        let image: Uint8Array;
        let expectedSha256: string | undefined;

        if (source === 'github') {
          if (flashMode === 'app') {
            setStage(`Downloading app-only firmware for ${variant}...`);
            appendLog(`Downloading app-only firmware for ${variant}${ghLatest?.tag ? ` (${ghLatest.tag})` : ''}...`);
            const fetched = await fetchGithubBridgeAppBinary(gatePhone!, variant, ghLatest?.tag);
            image = fetched.bytes;
            expectedSha256 = fetched.sha256 || undefined;
            appendLog(
              `Downloaded ${fetched.filename} (${image.byteLength.toLocaleString()} bytes` +
                (fetched.version ? `, version ${fetched.version}` : '') +
                ').',
            );
          } else {
            setStage(`Downloading dks-bridge-${variant}-merged.bin...`);
            appendLog(`Downloading merged firmware for ${variant}${ghLatest?.tag ? ` (${ghLatest.tag})` : ''}...`);
            const fetched = await fetchGithubMergedBridgeFirmware(variant, ghLatest?.tag);
            image = fetched.bytes;
            expectedSha256 = fetched.sha256 || undefined;
            appendLog(
              `Downloaded ${image.byteLength.toLocaleString()} bytes` +
                (fetched.version ? ` (version ${fetched.version})` : '') +
                '.',
            );
          }
        } else {
          setStage('Reading local firmware file...');
          image = new Uint8Array(await localFile!.arrayBuffer());
          appendLog(`Loaded ${localFile!.name} (${image.byteLength.toLocaleString()} bytes).`);
        }

        const result = await flashEsp32P4OverWebSerial({
          image,
          mode: flashMode,
          expectedSha256,
          before: manualBootMode ? 'no_reset' : 'default_reset',
          eraseAll: flashMode === 'merged' && eraseAll,
          port,
          signal: controller.signal,
          onStage: (nextStage) => setStage(nextStage),
          onProgress: (written, total) => setProgress({ written, total }),
          onLog: appendLog,
        });

        setFlashedResult(result);

        if (flashMode === 'merged' && autoConfigureServer && bridgeUrl && !controller.signal.aborted) {
          setProgress(null);
          setStage('Waiting for board to boot...');
          appendLog('Waiting 4.5s for board to boot...');
          await waitAbortable(4500, controller.signal);

          setStage('Configuring server URL over USB-C...');
          appendLog(`Configuring server URL (${bridgeUrl}) over USB-C...`);

          try {
            let configured = false;
            let lastErr: unknown = null;
            for (let attempt = 1; attempt <= 4 && !configured; attempt++) {
              if (controller.signal.aborted) throw lastErr ?? new DOMException('Aborted', 'AbortError');
              let session: Awaited<ReturnType<typeof openBridgeSerialProvisioner>> | null = null;
              try {
                session = await openBridgeSerialProvisioner(port);
                const info = await session.info();
                await session.configure({ serverUrl: bridgeUrl }, info.features);
                appendLog(`Configured serverUrl: ${bridgeUrl}`);
                appendLog(`Device ID: ${info.deviceId}`);
                if (info.claimCode) {
                  appendLog(`Claim code: ${info.claimCode}`);
                }
                setStage('Done.');
                onFeedback({
                  severity: 'success',
                  text: `Flashed ${result.chip} and configured ${bridgeUrl}. Board is restarting to connect.`,
                });
                configured = true;
              } catch (attemptErr) {
                lastErr = attemptErr;
                if (controller.signal.aborted || attempt >= 4) throw attemptErr;
                appendLog(`Board still booting (attempt ${attempt}/4: ${errorText(attemptErr)}); retrying in 2.5s...`);
                await waitAbortable(2500, controller.signal);
              } finally {
                if (session) {
                  await session.close().catch(() => {});
                }
              }
            }
          } catch (cfgErr) {
            if (controller.signal.aborted) throw cfgErr;
            const cfgText = errorText(cfgErr);
            setStage('');
            appendLog(`WARNING: Post-flash auto-configure failed: ${cfgText}`);
            onFeedback({
              severity: 'warning',
              text: `Flashed ${result.chip}${result.mac ? ` (${result.mac})` : ''} cleanly, but automatic server configuration failed (${cfgText}). Click "Provision over USB-C" to set the server URL.`,
            });
          }
        } else if (flashMode === 'app') {
          onFeedback({
            severity: 'success',
            text: `Updated app firmware on ${result.chip}${result.mac ? ` (${result.mac})` : ''} at 0x30000 (Wi-Fi, NVS & Security 2 keys preserved).`,
          });
        } else {
          onFeedback({
            severity: 'success',
            text: `Flashed ${result.chip}${result.mac ? ` (${result.mac})` : ''} successfully. You can now provision the bridge over USB-C.`,
          });
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setStage('');
        if (isChooserCancelled(err)) return;
        const text = errorText(err);
        appendLog(`ERROR: ${text}`);
        onFeedback({ severity: 'error', text });
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setFlashing(false);
      }
    })();
  };

  if (!visible) return null;

  const percent = progress && progress.total > 0
    ? Math.min(100, Math.round((progress.written / progress.total) * 100))
    : null;

  return (
    <Stack spacing={2}>
      <Alert severity="info">
        Connect the board&apos;s USB-C UART0 port. If auto-reset fails, hold <strong>BOOT</strong> while tapping{' '}
        <strong>RESET</strong>.
      </Alert>

      {!supported && (
        <Alert severity="warning">
          Web Serial is unavailable in this browser. Use Chrome, Edge, or Opera on desktop over HTTPS to flash a blank
          board over USB-C.
        </Alert>
      )}

      <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-surface-low)' }}>
        <Stack spacing={1}>
          <Typography variant="subtitle2">Flash mode</Typography>
          <ToggleButtonGroup
            exclusive
            size="small"
            fullWidth
            value={flashMode}
            disabled={flashing}
            sx={{ flexDirection: { xs: 'column', sm: 'row' } }}
            onChange={(_, next: BridgeFlashMode | null) => {
              if (!next) return;
              setFlashMode(next);
              setLocalFile(null);
            }}
          >
            <ToggleButton value="merged">
              Full Flash (0x0, Factory / Blank Board)
            </ToggleButton>
            <ToggleButton value="app">
              App-Only Update (0x30000, Preserves Wi-Fi &amp; NVS)
            </ToggleButton>
          </ToggleButtonGroup>
          <Typography variant="caption" color="text.secondary">
            {flashMode === 'app'
              ? 'Flashes only ota_0 at 0x30000 with eraseAll disabled — preserves NVS, deviceId, Wi-Fi credentials, server URL, and Security 2 keys.'
              : 'Flashes the full merged image (bootloader, partition table, and app) at 0x0 for blank or factory boards.'}
          </Typography>
        </Stack>
      </Paper>

      <TextField
        select
        size="small"
        label="Board variant"
        value={variant}
        disabled={flashing}
        onChange={(e) => setVariant(e.target.value as BridgeBoardVariant)}
        fullWidth
      >
        {BOARD_VARIANT_OPTIONS.map((opt) => (
          <MenuItem key={opt.value} value={opt.value}>
            {opt.label}
          </MenuItem>
        ))}
      </TextField>

      <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-surface-low)' }}>
        <Stack spacing={1}>
          <Typography variant="subtitle2">Firmware source</Typography>
          <RadioGroup
            value={source}
            onChange={(e) => setSource(e.target.value as 'github' | 'local')}
          >
            <FormControlLabel
              value="github"
              disabled={flashing || (flashMode === 'app' && !gatePhone)}
              control={<Radio size="small" />}
              label={(
                <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <span>
                    {flashMode === 'app' && !gatePhone
                      ? 'Latest GitHub Release (open from a gate to fetch app-bin)'
                      : 'Latest GitHub Release'}
                  </span>
                  {ghLoading && <CircularProgress size={14} />}
                  {ghLatest && (
                    <Chip size="small" variant="outlined" label={`${ghLatest.tag || ghLatest.version}`} />
                  )}
                  {!ghLoading && (
                    <Button
                      size="small"
                      variant="text"
                      disabled={flashing}
                      onClick={(e) => {
                        e.preventDefault();
                        void loadGithubLatest(true);
                      }}
                    >
                      Refresh
                    </Button>
                  )}
                </Stack>
              )}
            />
            <FormControlLabel
              value="local"
              disabled={flashing}
              control={<Radio size="small" />}
              label={flashMode === 'app' ? 'Local app .bin file' : 'Local *-merged.bin file'}
            />
          </RadioGroup>

          {source === 'github' && ghError && (
            <Alert severity="warning">
              Could not check latest GitHub release metadata ({ghError}). Flashing will still attempt to download the
              latest release for <code>{variant}</code>, or you can choose a local file.
            </Alert>
          )}

          {source === 'local' && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'center' } }}>
              <Button
                variant="outlined"
                component="label"
                size="small"
                disabled={flashing}
              >
                {flashMode === 'app' ? 'Choose .bin' : 'Choose *-merged.bin'}
                <input
                  type="file"
                  hidden
                  accept=".bin,application/octet-stream"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    setLocalFile(file);
                  }}
                />
              </Button>
              <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                {localFile
                  ? `${localFile.name} (${(localFile.size / (1024 * 1024)).toFixed(2)} MB)`
                  : 'No file selected'}
              </Typography>
            </Stack>
          )}
        </Stack>
      </Paper>

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
        {flashMode === 'merged' && (
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={eraseAll}
                disabled={flashing}
                onChange={(e) => setEraseAll(e.target.checked)}
              />
            }
            label="Erase flash before writing"
          />
        )}
        <FormControlLabel
          control={
            <Checkbox
              size="small"
              checked={manualBootMode}
              disabled={flashing}
              onChange={(e) => setManualBootMode(e.target.checked)}
            />
          }
          label="Manual download mode (already held BOOT + RST)"
        />
      </Stack>

      {flashMode === 'merged' && (
        <FormControlLabel
          sx={{
            alignItems: 'flex-start',
            '& .MuiFormControlLabel-label': { overflowWrap: 'anywhere', minWidth: 0 },
          }}
          control={
            <Checkbox
              size="small"
              checked={Boolean(bridgeUrl) && autoConfigureServer}
              disabled={flashing || !bridgeUrl}
              onChange={(e) => setAutoConfigureServer(e.target.checked)}
            />
          }
          label={
            bridgeUrl
              ? `Configure this server URL (${bridgeUrl}) after flashing`
              : 'Configure this server URL after flashing'
          }
        />
      )}

      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Button
          variant="contained"
          disabled={
            !supported
            || flashing
            || (flashMode === 'app' && source === 'github' && !gatePhone)
            || (source === 'local' && !localFile)
          }
          startIcon={flashing ? <CircularProgress size={16} color="inherit" /> : undefined}
          onClick={handleFlash}
        >
          {flashing
            ? 'Flashing...'
            : flashMode === 'app'
              ? 'Connect & Update App (0x30000)'
              : 'Connect & Flash (USB-C)'}
        </Button>

        {flashedResult && (
          <Button variant="outlined" color="success" onClick={onSwitchToUsbProv}>
            Provision over USB-C
          </Button>
        )}

        {logs.length > 0 && (
          <Button
            size="small"
            color="inherit"
            onClick={() => setShowLogs((prev) => !prev)}
          >
            {showLogs ? 'Hide logs' : `Show logs (${logs.length})`}
          </Button>
        )}
      </Stack>

      {(flashing || stage || progress) && (
        <Stack spacing={0.75}>
          <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <Typography variant="body2" color="text.secondary">
              {stage || 'Working...'}
            </Typography>
            {percent !== null && (
              <Typography variant="caption" sx={{ fontFamily: 'monospace', fontWeight: 600 }}>
                {percent}%
              </Typography>
            )}
          </Stack>
          <LinearProgress
            variant={percent !== null ? 'determinate' : 'indeterminate'}
            value={percent ?? undefined}
          />
        </Stack>
      )}

      <Collapse in={showLogs && logs.length > 0}>
        <Box
          component="pre"
          sx={{
            m: 0,
            p: 1.5,
            maxHeight: 220,
            maxWidth: '100%',
            overflow: 'auto',
            borderRadius: 1.5,
            bgcolor: 'var(--md-surface-lowest)',
            fontFamily: 'monospace',
            fontSize: '0.75rem',
            lineHeight: 1.45,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            overflowWrap: 'anywhere',
          }}
        >
          {logs.join('\n')}
        </Box>
      </Collapse>
    </Stack>
  );
}

/**
 * Dialog for provisioning a new or existing Serial Bridge over LAN (`PC-21`), USB-C Web Serial,
 * or Web Bluetooth (`p4-wifi6` / `p4-nano`), with inline gate claim (`POST /api/gates/:phone/bridges`).
 */
export function BridgeProvisionDialog({
  open,
  onClose,
  gatePhone,
  gapi,
  bridgeUrl,
  onClaimed,
}: BridgeProvisionDialogProps) {
  useBackLayer(open, onClose);
  const openRef = useRef(open);
  openRef.current = open;

  const [tab, setTab] = useState(0);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [copiedLabel, setCopiedLabel] = useState('');

  // LAN handoff & inline claim state
  const [lanHost, setLanHost] = useState('');
  const [lanDeviceId, setLanDeviceId] = useState('');
  const [lanName, setLanName] = useState('');
  const [lanClaimCode, setLanClaimCode] = useState('');
  const [lanAssign, setLanAssign] = useState(false);
  const [lanClaiming, setLanClaiming] = useState(false);

  const serialSupported = isWebSerialSupported();
  const bleSupported = isWebBluetoothSupported();

  useEffect(() => {
    openRef.current = open;
    if (!open) {
      setFeedback(null);
      setCopiedLabel('');
    }
    return () => {
      openRef.current = false;
    };
  }, [open]);

  const copyText = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedLabel(label);
      setTimeout(() => setCopiedLabel((curr) => (curr === label ? '' : curr)), 2000);
    } catch {
      setFeedback({ severity: 'error', text: 'Could not copy to clipboard.' });
    }
  };

  const effectiveBridgeUrl = useMemo(() => {
    if (typeof window !== 'undefined' && window.location.protocol === 'https:' && window.location.host) {
      return `wss://${window.location.host}/api/bridge/v1`;
    }
    return bridgeUrl?.trim() || null;
  }, [bridgeUrl]);

  const lanHandoff = useMemo(() => {
    const host = lanHost.trim();
    const url = effectiveBridgeUrl ?? '';
    if (!host || !url) return { url: '', error: '' };
    try {
      return { url: buildLocalSetupHandoffUrl(host, url), error: '' };
    } catch (err) {
      return { url: '', error: errorText(err) };
    }
  }, [lanHost, effectiveBridgeUrl]);

  const submitClaim = async (deviceId: string, name: string, claimCode: string, assign: boolean) => {
    const reply = await gapi<{ bridge: BridgeDeviceInfo }>('POST', '/bridges', {
      deviceId: deviceId.trim(),
      name: name.trim(),
      claimCode: claimCode.trim(),
      ...(assign && { assign: true }),
    });
    return reply.bridge;
  };

  const handleLanClaim = async (event: FormEvent) => {
    event.preventDefault();
    setLanClaiming(true);
    setFeedback(null);
    try {
      const created = await submitClaim(lanDeviceId, lanName, lanClaimCode, lanAssign);
      setLanDeviceId('');
      setLanName('');
      setLanClaimCode('');
      setFeedback({
        severity: 'success',
        text: lanAssign
          ? `Registered bridge "${created.name}" and switched gate to Serial Bridge.`
          : `Registered bridge "${created.name}".`,
      });
      onClaimed?.(created, lanAssign);
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setLanClaiming(false);
    }
  };

  // CRITICAL: requestBridgeSerialPort() MUST be called synchronously inside the click handler (no await before it).
  const startSerialConnect = () => {
    const portPromise = requestBridgeSerialPort();
    return async (isStale: () => boolean): Promise<CarrierConnection | null> => {
      const port = await portPromise;
      if (isStale()) return null;
      const prov = await openBridgeSerialProvisioner(port);
      if (isStale()) {
        await prov.close().catch(() => {});
        return null;
      }
      try {
        const info = await prov.info();
        if (isStale()) {
          await prov.close().catch(() => {});
          return null;
        }
        return {
          info,
          refresh: () => prov.info(),
          identify: () => prov.identify(),
          configure: (payload, currentInfo) => prov.configure(payload, currentInfo.features),
          close: () => prov.close(),
        };
      } catch (err) {
        await prov.close().catch(() => {});
        throw err;
      }
    };
  };

  // CRITICAL: requestBridgeBluetoothDevice() MUST be called synchronously inside the click handler (no await before it).
  const startBleConnect = () => {
    const devicePromise = requestBridgeBluetoothDevice();
    return async (isStale: () => boolean): Promise<CarrierConnection | null> => {
      const device = await devicePromise;
      if (isStale()) return null;
      const session = await connectBridgeBluetooth(device);
      if (isStale()) {
        await session.close().catch(() => {});
        return null;
      }
      return {
        info: session.info,
        authenticateSec2: (username, password) => session.authenticateSec2(username, password),
        refresh: () => session.readInfo(),
        identify: () => session.identify(),
        configure: (payload) => session.configure(payload),
        flashOta: (bytes, boardVariant, onProgress, opts) =>
          session.flashOta(bytes, boardVariant, onProgress, opts),
        abortOta: () => session.abortOta(),
        close: () => session.close(),
      };
    };
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ px: { xs: 1.5, sm: 2 }, py: 1.5 }}>
        Set up a Serial Bridge{gatePhone ? ` for ${gatePhone}` : ''}
      </DialogTitle>
      <DialogContent dividers sx={{ p: { xs: 1.5, sm: 2 }, overflowX: 'hidden' }}>
        <Stack spacing={2} sx={{ minWidth: 0, maxWidth: '100%' }}>
          <Tabs
            value={tab}
            onChange={(_, next: number) => {
              setTab(next);
              setFeedback(null);
            }}
            variant="scrollable"
            scrollButtons="auto"
            allowScrollButtonsMobile
            sx={{ maxWidth: '100%', borderBottom: 1, borderColor: 'divider' }}
          >
            <Tab label="LAN" />
            <Tab label="USB (Serial)" />
            <Tab label="Bluetooth" />
            <Tab label="Flash Blank Board" />
          </Tabs>

          {feedback && (
            <Alert severity={feedback.severity} role={feedback.severity === 'error' ? 'alert' : undefined}>
              {feedback.text}
            </Alert>
          )}

          {tab === 0 && (
            <Stack spacing={2}>
              <Typography variant="body2" color="text.secondary">
                Open the bridge&apos;s built-in Local Setup Page over HTTP on your LAN. This works in every browser
                (including iOS Safari and Firefox) with zero Mixed Content, and runs pure-JS Security 2 on{' '}
                <code>http://</code> when the bridge is already linked.
              </Typography>

              {effectiveBridgeUrl ? (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'center' } }}>
                  <TextField
                    size="small"
                    label="Server Bridge URL"
                    value={effectiveBridgeUrl}
                    fullWidth
                    slotProps={{ input: { readOnly: true } }}
                  />
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<ContentCopyIcon />}
                    onClick={() => { void copyText('bridgeUrl', effectiveBridgeUrl); }}
                    sx={{ flexShrink: 0 }}
                  >
                    {copiedLabel === 'bridgeUrl' ? 'Copied' : 'Copy'}
                  </Button>
                </Stack>
              ) : (
                <Alert severity="warning">
                  This server does not have a public Bridge WebSocket URL configured (`transports.bridgeUrl`).
                </Alert>
              )}

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'flex-start' } }}>
                <TextField
                  size="small"
                  label="Bridge IP or .local hostname"
                  placeholder="192.168.1.50 or dks-bridge-1234.local"
                  value={lanHost}
                  error={Boolean(lanHandoff.error)}
                  helperText={lanHandoff.error || 'Enter the bridge LAN IPv4 address or <hostname>.local.'}
                  fullWidth
                  onChange={(e) => setLanHost(e.target.value)}
                />
                <Stack direction="row" spacing={1} useFlexGap sx={{ flexShrink: 0, flexWrap: 'wrap', pt: { sm: 0.25 } }}>
                  <Button
                    variant="contained"
                    endIcon={<OpenInNewIcon />}
                    disabled={!lanHandoff.url}
                    component="a"
                    href={lanHandoff.url || undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open
                  </Button>
                  <Button
                    variant="outlined"
                    startIcon={<ContentCopyIcon />}
                    disabled={!lanHandoff.url}
                    onClick={() => { void copyText('handoff', lanHandoff.url); }}
                  >
                    {copiedLabel === 'handoff' ? 'Copied' : 'Copy link'}
                  </Button>
                </Stack>
              </Stack>

              <Divider />

              <form onSubmit={handleLanClaim} autoComplete="off">
                <Stack spacing={1.5}>
                  <Typography variant="subtitle2">Register bridge to this gate</Typography>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: 'flex-end' }, flexWrap: 'wrap' }}>
                    <Field label="Device ID (16 hex)">
                      <TextField
                        size="small"
                        value={lanDeviceId}
                        required
                        placeholder="0123456789ABCDEF"
                        sx={{ width: { xs: '100%', sm: 'auto' } }}
                        slotProps={{ htmlInput: { maxLength: 24 } }}
                        onChange={(e) => setLanDeviceId(e.target.value)}
                      />
                    </Field>
                    <Field label="Name">
                      <TextField
                        size="small"
                        value={lanName}
                        required
                        placeholder="Main Gate Bridge"
                        sx={{ width: { xs: '100%', sm: 'auto' } }}
                        slotProps={{ htmlInput: { maxLength: 64 } }}
                        onChange={(e) => setLanName(e.target.value)}
                      />
                    </Field>
                    <Field label="Claim code">
                      <TextField
                        size="small"
                        value={lanClaimCode}
                        required
                        placeholder="XXXX-XXXX"
                        sx={{ width: { xs: '100%', sm: 'auto' } }}
                        slotProps={{ htmlInput: { maxLength: 9 } }}
                        onChange={(e) => setLanClaimCode(formatClaimCode(e.target.value))}
                      />
                    </Field>
                    <Button
                      type="submit"
                      variant="contained"
                      disabled={lanClaiming}
                      startIcon={lanClaiming ? <CircularProgress size={16} color="inherit" /> : undefined}
                    >
                      Register bridge
                    </Button>
                  </Stack>
                  <FormControlLabel
                    control={
                      <Checkbox
                        size="small"
                        checked={lanAssign}
                        onChange={(e) => setLanAssign(e.target.checked)}
                      />
                    }
                    label="Switch gate to Serial Bridge after registering"
                  />
                </Stack>
              </form>
            </Stack>
          )}

          <CarrierProvisionSection
            visible={tab === 1}
            open={open}
            openRef={openRef}
            supported={serialSupported}
            unsupportedMessage={(
              <>
                Web Serial is not supported in this browser. Use Chrome, Edge, or Opera on desktop (or Chrome 148+ on
                Android) over HTTPS, or use the <strong>Provision over LAN</strong> tab.
              </>
            )}
            connectLabel="Connect USB-C Bridge"
            reconnectLabel="Reconnect USB-C"
            carrierLabel="USB-C"
            gatePhone={gatePhone}
            bridgeUrl={effectiveBridgeUrl}
            onFeedback={setFeedback}
            submitClaim={submitClaim}
            onClaimed={onClaimed}
            startConnect={startSerialConnect}
          />

          <CarrierProvisionSection
            visible={tab === 2}
            open={open}
            openRef={openRef}
            supported={bleSupported}
            intro={(
              <Typography variant="body2" color="text.secondary">
                Bluetooth provisioning is available on <strong>p4-wifi6</strong> and <strong>p4-nano</strong> bridges only.{' '}
                <strong>p4-eth</strong> boards have no Bluetooth radio — use <strong>LAN</strong> or{' '}
                <strong>USB (Serial)</strong>.
              </Typography>
            )}
            unsupportedMessage={(
              <>
                Web Bluetooth is not supported in this browser. Use Chrome or Edge on desktop or Android over HTTPS,
                or use the <strong>LAN</strong> tab.
              </>
            )}
            connectLabel="Connect Bluetooth Bridge"
            reconnectLabel="Reconnect Bluetooth"
            carrierLabel="Bluetooth"
            gatePhone={gatePhone}
            bridgeUrl={effectiveBridgeUrl}
            onFeedback={setFeedback}
            submitClaim={submitClaim}
            onClaimed={onClaimed}
            startConnect={startBleConnect}
          />

          <FlashBlankBoardSection
            visible={tab === 3}
            open={open}
            supported={serialSupported}
            gatePhone={gatePhone}
            bridgeUrl={effectiveBridgeUrl}
            onFeedback={setFeedback}
            onSwitchToUsbProv={() => {
              setTab(1);
              setFeedback(null);
            }}
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: { xs: 1.5, sm: 2 }, py: 1.5 }}>
        <Button color="inherit" onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
