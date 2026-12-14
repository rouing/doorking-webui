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
  LinearProgress,
  MenuItem,
  Paper,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import type {
  BridgeAdminConfig,
  BridgeAdminStatus,
  BridgeAtCommandResult,
  BridgeConfigTrialStatus,
  BridgeDeviceInfo,
  BridgeLogsPage,
  BridgeRadioInfo,
  BridgeRadioSettings,
} from '../types.ts';
import { bridgeAdminApi, errorText } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { formatBoardVariant, formatKeySource } from '../lib/shared.ts';
import { Field } from '../panes/fields.tsx';
import {
  BRIDGE_ADMIN_MESSAGES,
  buildBridgeConfigDiff,
  buildRadioSettingsDiff,
  canSubmitRadioAction,
  evaluateBridgeAdminState,
  getBridgeStatusDisplayModel,
  MAX_RADIO_CHANGES,
  RADIO_FIELD_SPECS,
  validateBridgeConfigDraft,
  validateRadioSettings,
  validateRc9AtCommands,
} from './bridge-admin-helpers.ts';

interface BridgeAdminProps {
  phone: string;
  bridge: BridgeDeviceInfo;
  jobRunning?: boolean;
  onClose?: () => void;
  onChanged?: () => void;
}

type AdminTab = 'status' | 'logs' | 'network' | 'radio';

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

/**
 * Capability-aware Bridge Admin panel for a selected `(gatePhone, bridge)`.
 */
export function BridgeAdmin({ phone, bridge, jobRunning = false, onClose, onChanged }: BridgeAdminProps) {
  const client = useMemo(() => bridgeAdminApi(phone, bridge.id), [phone, bridge.id]);
  const [dialog, confirm] = useConfirm();
  const [tab, setTab] = useState<AdminTab>('status');
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error' | 'info' | 'warning'; text: string; offerStatus?: boolean } | null>(null);

  // Status state
  const [status, setStatus] = useState<BridgeAdminStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);

  // Logs state
  const [logs, setLogs] = useState<BridgeLogsPage | null>(null);
  const [logsSince, setLogsSince] = useState('0');
  const [logsMax, setLogsMax] = useState('50');
  const [logsLoading, setLogsLoading] = useState(false);

  // Config & 300 s auto-revert trial state
  const [config, setConfig] = useState<BridgeAdminConfig | null>(null);
  const [configDraft, setConfigDraft] = useState<BridgeAdminConfig | null>(null);
  const [configLoading, setConfigLoading] = useState(false);
  const [configSaving, setConfigSaving] = useState(false);
  const [trial, setTrial] = useState<BridgeConfigTrialStatus | null>(null);
  const trialTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const attemptedTabsRef = useRef<Set<string>>(new Set());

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

  const effectiveBridge = useMemo<BridgeDeviceInfo>(() => {
    if (!status) return bridge;
    return {
      ...bridge,
      boardVariant: status.boardVariant,
      chipRev: status.chipRev,
      keySource: status.keySource,
      features: status.features,
      firmware: status.diag.firmware ?? status.firmware ?? bridge.firmware,
      radio: status.usb.radio?.state ?? bridge.radio,
    };
  }, [bridge, status]);

  const adminState = useMemo(
    () => evaluateBridgeAdminState({ bridge: effectiveBridge, radioInfo, jobRunning }),
    [effectiveBridge, radioInfo, jobRunning],
  );

  const stopTrialPolling = useCallback(() => {
    if (trialTimerRef.current !== null) {
      clearTimeout(trialTimerRef.current);
      trialTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopTrialPolling();
    };
  }, [stopTrialPolling]);

  useEffect(() => {
    attemptedTabsRef.current.clear();
    stopTrialPolling();
    setStatus(null);
    setLogs(null);
    setConfig(null);
    setConfigDraft(null);
    setTrial(null);
    setRadioInfo(null);
    setRadioDraft({});
    setAtResults(null);
    setFeedback(null);
  }, [bridge.id, stopTrialPolling]);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const reply = await client.getStatus();
      if (!mountedRef.current) return;
      setStatus(reply);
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
      const parsedMax = Math.min(100, Math.max(1, Number.parseInt(logsMax, 10) || 50));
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
    } catch (err) {
      if (!mountedRef.current) return;
      setFeedback({ severity: 'error', text: `Could not load bridge config: ${errorText(err)}`, offerStatus: true });
    } finally {
      if (mountedRef.current) setConfigLoading(false);
    }
  }, [client]);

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
    try {
      const next = await client.getConfigTrial();
      if (!mountedRef.current) return;
      setTrial(next);
      if (next.status !== 'pending') {
        stopTrialPolling();
        if (next.status === 'committed') {
          setFeedback({ severity: 'success', text: 'New network/server settings committed after bridge reconnect.' });
          onChanged?.();
          void loadStatus();
          void loadConfig();
        } else if (next.status === 'reverted' || next.status === 'timed_out') {
          setFeedback({ severity: 'warning', text: 'Bridge did not confirm within 5 minutes and reverted to the previous settings.' });
          onChanged?.();
          void loadStatus();
          void loadConfig();
        }
        return;
      }
    } catch {
      // Bridge may still be restarting; keep polling until terminal state.
    }
    if (mountedRef.current) {
      trialTimerRef.current = setTimeout(() => {
        void pollTrial();
      }, 3000);
    }
  }, [client, loadConfig, loadStatus, onChanged, stopTrialPolling]);

  const startTrialPolling = useCallback(() => {
    stopTrialPolling();
    void pollTrial();
  }, [pollTrial, stopTrialPolling]);

  useEffect(() => {
    if (adminState.readsDisabled) return;
    const attemptKey = `${bridge.id}:${tab}`;
    if (attemptedTabsRef.current.has(attemptKey)) return;
    if (tab === 'status' && !status && !statusLoading) {
      attemptedTabsRef.current.add(attemptKey);
      void loadStatus();
    } else if (tab === 'logs' && !logs && !logsLoading) {
      attemptedTabsRef.current.add(attemptKey);
      void loadLogs(0);
    } else if (tab === 'network' && !config && !configLoading) {
      attemptedTabsRef.current.add(attemptKey);
      void loadConfig();
    } else if (tab === 'radio' && !radioInfo && !radioLoading) {
      attemptedTabsRef.current.add(attemptKey);
      void loadRadio();
    }
  }, [
    adminState.readsDisabled,
    bridge.id,
    config,
    configLoading,
    loadConfig,
    loadLogs,
    loadRadio,
    loadStatus,
    logs,
    logsLoading,
    radioInfo,
    radioLoading,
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

  const handleSaveConfig = async () => {
    if (!configDraft || adminState.writesDisabled || configSaving || !configHasChanges || configHasErrors) return;
    const ok = await confirm({
      title: `Save network & server settings for "${bridge.name}"?`,
      body: 'The bridge restarts. It keeps the new settings only if it completes welcome within 5 minutes; otherwise it goes back to the previous ones.',
      action: 'Save & restart',
    });
    if (!ok) return;
    setConfigSaving(true);
    setFeedback(null);
    try {
      const reply = await client.setConfig(configDiff);
      if (reply.restarting) {
        setTrial({ status: 'pending', trialSeconds: reply.trialSeconds ?? 300, remainingS: reply.trialSeconds ?? 300 });
        setFeedback({ severity: 'info', text: 'Waiting for the bridge to reconnect within 5 minutes…' });
        startTrialPolling();
      } else {
        setFeedback({ severity: 'success', text: 'Bridge configuration saved.' });
        void loadConfig();
      }
      onChanged?.();
    } catch (err) {
      setFeedback({ severity: 'error', text: `Could not save config: ${errorText(err)}`, offerStatus: true });
    } finally {
      setConfigSaving(false);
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

  const statusDisplay = useMemo(
    () => (status ? getBridgeStatusDisplayModel(status) : null),
    [status],
  );

  const activeBanner = adminState.readsDisabledReason ?? adminState.writesDisabledReason;

  return (
    <Paper variant="outlined" sx={{ p: 2, mt: 1.5, borderRadius: 2 }}>
      {dialog}
      <Stack spacing={2}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between' }}>
          <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              Manage: {bridge.name}
            </Typography>
            <Chip
              size="small"
              color={effectiveBridge.online ? 'success' : 'default'}
              variant={effectiveBridge.online ? 'filled' : 'outlined'}
              label={effectiveBridge.online ? 'Online' : 'Offline'}
            />
            {statusDisplay ? (
              <>
                <Chip size="small" variant="outlined" label={statusDisplay.boardVariantLabel} />
                {status?.chipRev && <Chip size="small" variant="outlined" label={`Rev ${status.chipRev}`} />}
                <Chip
                  size="small"
                  variant="outlined"
                  color={statusDisplay.keySourceColor}
                  label={statusDisplay.keySourceLabel}
                />
              </>
            ) : (
              <>
                <Chip size="small" variant="outlined" label={formatBoardVariant(effectiveBridge.boardVariant)} />
                <Chip
                  size="small"
                  variant="outlined"
                  color={effectiveBridge.keySource === 'ecdsa_efuse' ? 'primary' : 'default'}
                  label={formatKeySource(effectiveBridge.keySource)}
                />
              </>
            )}
          </Stack>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <Button
              size="small"
              variant="outlined"
              color="error"
              disabled={adminState.restartDisabled || restartBusy}
              onClick={() => { void handleRestart(); }}
            >
              Restart
            </Button>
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

        <Tabs
          value={tab}
          onChange={(_e, next: AdminTab) => setTab(next)}
          variant="scrollable"
          scrollButtons="auto"
        >
          <Tab value="status" label="Status" />
          <Tab value="logs" label="Logs" />
          <Tab value="network" label="Network & server" />
          <Tab value="radio" label="Radio & AT" />
        </Tabs>

        {tab === 'status' && (
          <Stack spacing={1.5}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Button size="small" variant="outlined" disabled={adminState.readsDisabled || statusLoading} onClick={() => { void loadStatus(); }}>
                Refresh status
              </Button>
              {statusLoading && <CircularProgress size={16} />}
            </Stack>
            {status && statusDisplay && (
              <Stack spacing={1.5}>
                {status.diag.crash && (
                  <Alert severity="warning">
                    The bridge restarted after a crash in {status.diag.crash.task} ({status.diag.crash.pc}).
                  </Alert>
                )}
                <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  <Chip size="small" variant="outlined" color={status.flashEncryptionEnabled ? 'success' : 'default'} label={statusDisplay.flashEncryptionLabel} />
                  <Chip size="small" variant="outlined" color={status.nvsEncrypted ? 'success' : 'default'} label={statusDisplay.nvsEncryptionLabel} />
                  <Chip size="small" variant="outlined" label={`Config: ${status.diag.config?.lastChange ?? 'none'}`} />
                </Stack>
                <Table size="small">
                  <TableBody>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 600 }}>Firmware / IDF</TableCell>
                      <TableCell>{status.diag.firmware ?? status.firmware ?? '—'} · {status.diag.idf ?? status.idf ?? '—'}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 600 }}>Uptime / Reset reason</TableCell>
                      <TableCell>{formatUptime(status.diag.uptimeS ?? status.uptimeS ?? 0)} · {status.diag.resetReason ?? status.resetReason ?? '—'}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 600 }}>Network</TableCell>
                      <TableCell>
                        Link: {status.network.link ?? 'none'} · Ethernet: {status.network.ethLinkUp ? 'up' : 'down'} · IPv4 ({status.network.ipv4Mode}): {status.network.ipv4 ?? '—'} · GW: {status.network.gateway ?? '—'} · DNS: {status.network.dns ?? '—'}
                      </TableCell>
                    </TableRow>
                    {statusDisplay.showWifi && (
                      <TableRow>
                        <TableCell sx={{ fontWeight: 600 }}>Wi-Fi</TableCell>
                        <TableCell>
                          SSID: {statusDisplay.wifiSsid ?? '—'} · RSSI: {statusDisplay.wifiRssi !== null ? `${statusDisplay.wifiRssi} dBm` : '—'}
                        </TableCell>
                      </TableRow>
                    )}
                    <TableRow>
                      <TableCell sx={{ fontWeight: 600 }}>Server</TableCell>
                      <TableCell>{status.ws.url ?? '—'} ({status.ws.state ?? '—'})</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 600 }}>USB Serial</TableCell>
                      <TableCell>
                        {status.usb.ready ? 'Ready' : 'Not ready'} · {status.usb.baud ?? '—'} baud · USB {status.usb.usbVid ?? '—'}:{status.usb.usbPid ?? '—'} · RX {formatBytes(status.usb.rxBytes ?? 0)} / TX {formatBytes(status.usb.txBytes ?? 0)} / Dropped {status.usb.dropped ?? 0}
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 600 }}>Radio</TableCell>
                      <TableCell>
                        State: {status.usb.radio?.state ?? '—'} · Profile verified: {status.usb.radio?.profileVerified ? 'Yes' : 'No'} · Last result: {status.usb.radio?.lastResult ?? '—'}
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 600 }}>Heap & Clock</TableCell>
                      <TableCell>
                        Internal free: {formatBytes(status.diag.heap?.internalFree ?? 0)} (min {formatBytes(status.diag.heap?.internalMinFree ?? 0)}) · PSRAM free: {formatBytes(status.diag.heap?.psramFree ?? 0)} · Clock floor: {status.diag.clock?.floorSet ? 'Set' : 'Unset'}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </Stack>
            )}
          </Stack>
        )}

        {tab === 'logs' && (
          <Stack spacing={1.5}>
            <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <Field label="Since byte">
                <TextField
                  size="small"
                  value={logsSince}
                  onChange={(e) => setLogsSince(e.target.value)}
                  slotProps={{ htmlInput: { 'aria-label': 'Logs since byte' } }}
                />
              </Field>
              <Field label="Max lines">
                <TextField
                  size="small"
                  value={logsMax}
                  onChange={(e) => setLogsMax(e.target.value)}
                  slotProps={{ htmlInput: { 'aria-label': 'Logs max lines' } }}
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
                bgcolor: 'background.default',
                border: 1,
                borderColor: 'divider',
                fontFamily: 'monospace',
                fontSize: '0.75rem',
                maxHeight: 320,
                overflow: 'auto',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}
            >
              {logs ? (logs.lines.length > 0 ? logs.lines.join('\n') : 'No log output.') : 'No log output loaded.'}
            </Box>
          </Stack>
        )}

        {tab === 'network' && (
          <Stack spacing={1.5}>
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
              <Stack spacing={1.5}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  <Field label="Hostname">
                    <TextField
                      size="small"
                      value={configDraft.hostname}
                      disabled={adminState.writesDisabled || configSaving}
                      error={Boolean(configErrors.hostname)}
                      helperText={configErrors.hostname}
                      onChange={(e) => setConfigDraft({ ...configDraft, hostname: e.target.value })}
                    />
                  </Field>
                  <Field label="Network mode">
                    <TextField
                      select
                      size="small"
                      value={configDraft.netMode}
                      disabled={adminState.writesDisabled || configSaving}
                      onChange={(e) => setConfigDraft({ ...configDraft, netMode: e.target.value === 'static' ? 'static' : 'dhcp' })}
                    >
                      <MenuItem value="dhcp">DHCP</MenuItem>
                      <MenuItem value="static">Static IPv4</MenuItem>
                    </TextField>
                  </Field>
                  <Field label="Server URL (wss://)">
                    <TextField
                      size="small"
                      sx={{ minWidth: 260 }}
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
                        onChange={(e) => setConfigDraft({ ...configDraft, dns: e.target.value })}
                      />
                    </Field>
                  </Stack>
                )}
                {adminState.hasWifi && (
                  <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'action.hover' }}>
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
                <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
                  <Button
                    variant="contained"
                    disabled={adminState.writesDisabled || configSaving || !configHasChanges || configHasErrors}
                    onClick={() => { void handleSaveConfig(); }}
                  >
                    Save & test (300s auto-revert)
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

        {tab === 'radio' && (
          <Stack spacing={2}>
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
                        <TableCell sx={{ fontFamily: 'monospace' }}>{row.reply || '—'}</TableCell>
                        <TableCell>{row.ok ? 'Yes' : 'No'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Stack>
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}
