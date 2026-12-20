/// <reference path="./web-serial.d.ts" />
/**
 * @module web/ui/serial/WebSerialModal
 *
 * M3 Expressive dialog for Local RS-232 (Web Serial) operations:
 * - Pull Residents (`FULLHTTP.BIN`)
 * - Pull Activity (`rcv_out.bin`)
 * - Send to Gate (`FULLHTTP.BIN` + mandatory verify pull)
 * - Live Relays (`'K'` read + `'M'/'P'/'R'/'T'` toggle + audit log)
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  InputLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Select,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import LockOpenOutlinedIcon from '@mui/icons-material/LockOpenOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import UsbIcon from '@mui/icons-material/Usb';
import type { GateInfo, GatePrefs, SendPreview } from '../types.ts';
import { api, ApiError, errorText, type GateApi } from '../api.ts';
import { useBackLayer } from '../back.ts';
import { useConfirm } from '../Confirm.tsx';
import { openableRelaysOf, relayLabel } from '../format.ts';
import { FULL_IMAGE_SYNC_1812_NOTE, FULL_IMAGE_SYNC_NOTE, LOCAL_SERIAL_UNSUPPORTED_NOTE, SERIAL_BAUDS } from '../lib/shared.ts';
import { ChangesDiffTable } from '../panes/ChangesDiffTable.tsx';
import {
  loadWebSerialPrefs,
  runWebSerialPull,
  runWebSerialRelaysRead,
  runWebSerialRelaysSet,
  runWebSerialSend,
  saveWebSerialPrefs,
  type LocalSyncPhase,
} from './local-sync.ts';
import {
  formatSerialPortLabel,
  getGrantedSerialPorts,
  isWebSerialSupported,
  requestSerialPort,
  type SerialBaudRate,
  type SerialFlowControl,
} from './web-serial-stream.ts';

export type WebSerialMode = 'residents' | 'transactions' | 'send' | 'relays';

export interface WebSerialModalProps {
  open: boolean;
  mode: WebSerialMode;
  /** When true (e.g. on-site fallback on a DKS/TCP/server-RS-232 gate), allow switching modes inside the dialog. */
  allowModeSwitch?: boolean;
  gate: GateInfo;
  gapi: GateApi;
  prefs: GatePrefs;
  canSend: boolean;
  isAdmin: boolean;
  readOnly: boolean;
  onClose: () => void;
  onSynced: (summary: string) => Promise<void> | void;
}

const SERIES1812_WRITES_DISABLED_NOTE = 'Sending changes to 1812 gates is currently disabled on this server.';

const MODE_TITLES: Record<WebSerialMode, string> = {
  residents: 'Pull residents via Local RS-232',
  transactions: 'Pull activity via Local RS-232',
  send: 'Send to gate via Local RS-232',
  relays: 'Live relays via Local RS-232',
};

const PHASE_LABELS: Record<LocalSyncPhase, string> = {
  connecting: 'Connecting to gate…',
  reading: 'Reading from gate…',
  writing: 'Writing board image to gate…',
  verifying: 'Verifying sent board image…',
  committing: 'Saving on server…',
};

/**
 * Dialog driving all browser-side Web Serial transfers and on-site live relay tests.
 */
export function WebSerialModal({
  open,
  mode: initialMode,
  allowModeSwitch = false,
  gate,
  gapi,
  prefs,
  canSend,
  isAdmin,
  readOnly,
  onClose,
  onSynced,
}: WebSerialModalProps) {
  const supported = isWebSerialSupported();
  const is1812 = gate.systemFamily === 'series1812';
  const writesEnabled = gate.capabilities?.writesEnabled !== false;
  const effectiveInitialMode: WebSerialMode = is1812 && initialMode === 'relays' ? 'residents' : initialMode;
  const [mode, setMode] = useState<WebSerialMode>(effectiveInitialMode);
  const [baudRate, setBaudRate] = useState<SerialBaudRate>(() => loadWebSerialPrefs(gate.phoneNumber, gate.serialBaud, gate.systemFamily).baudRate);
  const [flowControl, setFlowControl] = useState<SerialFlowControl>(() => loadWebSerialPrefs(gate.phoneNumber, gate.serialBaud, gate.systemFamily).flowControl);
  const [port, setPort] = useState<SerialPort | null>(null);
  const [running, setRunning] = useState(false);
  const [phase, setPhase] = useState<LocalSyncPhase | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState('');
  const [sendPreview, setSendPreview] = useState<SendPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [relayCodes, setRelayCodes] = useState<string | null>(null);
  const [hiddenRelays, setHiddenRelays] = useState<number[]>([]);
  const [confirmDialog, confirm] = useConfirm();
  const abortRef = useRef<AbortController | null>(null);
  const logRef = useRef<HTMLPreElement>(null);

  // Sync mode + preferences when opening or switching gate.
  useEffect(() => {
    if (!open) return;
    setMode(effectiveInitialMode);
    const saved = loadWebSerialPrefs(gate.phoneNumber, gate.serialBaud, gate.systemFamily);
    setBaudRate(saved.baudRate);
    setFlowControl(saved.flowControl);
    setError('');
    setSummary('');
    setLog([]);
    setProgress(null);
    setPhase(null);
    setRelayCodes(null);
    setSendPreview(null);

    if (supported) {
      let alive = true;
      void getGrantedSerialPorts().then((ports) => {
        if (alive && ports.length > 0) setPort((cur) => cur ?? ports[0]);
      });
      return () => { alive = false; };
    }
    return undefined;
  }, [open, effectiveInitialMode, gate.phoneNumber, gate.serialBaud, gate.systemFamily, supported]);

  // Auto-scroll log tail as lines stream in.
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log]);

  // Fetch GET /send diff preview when in 'send' mode.
  useEffect(() => {
    if (!open || mode !== 'send' || !canSend || readOnly || !isAdmin || !writesEnabled) {
      setSendPreview(null);
      return;
    }
    let alive = true;
    setPreviewLoading(true);
    setError('');
    void gapi<SendPreview>('GET', '/send').then(
      (preview) => { if (alive) setSendPreview(preview); },
      (err) => { if (alive) setError(errorText(err)); },
    ).finally(() => { if (alive) setPreviewLoading(false); });
    return () => { alive = false; };
  }, [open, mode, canSend, readOnly, isAdmin, writesEnabled, gapi]);

  // Fetch per-user hiddenRelays when in 'relays' mode.
  useEffect(() => {
    if (!open || mode !== 'relays') return;
    let alive = true;
    void api<{ hiddenRelays?: Record<string, number[]> }>('GET', '/api/me').then(
      (me) => { if (alive) setHiddenRelays(me.hiddenRelays?.[gate.phoneNumber] ?? []); },
      () => { if (alive) setHiddenRelays([]); },
    );
    return () => { alive = false; };
  }, [open, mode, gate.phoneNumber]);

  const appendLog = useCallback((line: string) => {
    setLog((prev) => [...prev.slice(-199), line]);
  }, []);

  const updateBaud = (next: SerialBaudRate) => {
    setBaudRate(next);
    saveWebSerialPrefs(gate.phoneNumber, { baudRate: next, flowControl });
  };

  const updateFlow = (next: SerialFlowControl) => {
    setFlowControl(next);
    saveWebSerialPrefs(gate.phoneNumber, { baudRate, flowControl: next });
  };

  /** Selects or changes the serial port directly inside a user click gesture. */
  const handleSelectPort = async (): Promise<SerialPort | null> => {
    setError('');
    try {
      const chosen = await requestSerialPort();
      setPort(chosen);
      return chosen;
    } catch (err) {
      const name = (err as { name?: string } | null)?.name;
      if (name !== 'NotFoundError') setError(errorText(err));
      return null;
    }
  };

  /** Ensures a port is selected BEFORE any async API calls so user activation is preserved. */
  const ensurePortInGesture = async (): Promise<SerialPort | null> => {
    if (port) return port;
    return handleSelectPort();
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    appendLog('Cancelling…');
  };

  const handleClose = () => {
    if (running) return;
    onClose();
  };
  useBackLayer(open, () => {
    if (running) return true;
    onClose();
  });

  const startTransfer = async () => {
    if (running || !supported) return;
    // CRITICAL: requestSerialPort() MUST run before any api() call to preserve transient user gesture.
    const chosen = await ensurePortInGesture();
    if (!chosen) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError('');
    setSummary('');
    setLog([]);
    setProgress(null);

    const commonOpts = {
      port: chosen,
      baudRate,
      flowControl,
      signal: controller.signal,
      onLog: appendLog,
      onPhase: setPhase,
      onProgress: setProgress,
    };

    try {
      if (mode === 'residents' || mode === 'transactions') {
        const reply = await runWebSerialPull(gate.phoneNumber, mode, commonOpts);
        setSummary(reply.summary || (mode === 'residents' ? 'Residents pulled.' : 'Activity pulled.'));
        await onSynced(reply.summary || 'Local RS-232 sync completed.');
      } else if (mode === 'send') {
        const reply = await runWebSerialSend(gate.phoneNumber, {
          ...commonOpts,
          expectedChangedBlocks: sendPreview?.changedBlocks,
        });
        setSummary(reply.summary || 'Working copy sent and verified.');
        await onSynced(reply.summary || 'Local RS-232 send verified.');
      } else if (mode === 'relays') {
        const codes = await runWebSerialRelaysRead(commonOpts);
        setRelayCodes(codes);
      }
    } catch (err) {
      if (controller.signal.aborted) {
        setError('Operation cancelled.');
      } else {
        setError(errorText(err));
        const status = err instanceof ApiError
          ? err.status
          : (err as { status?: number } | null)?.status;
        if (mode === 'send' && status === 409) {
          // Server already ran applyResidentsPull on verification mismatch; sync UI state & preview.
          try {
            await onSynced?.('Send verification mismatch; refreshed working copy from gate.');
          } catch { /* keep the 409 error visible */ }
          void gapi<SendPreview>('GET', '/send').then(
            (preview) => { setSendPreview(preview); },
            () => { setSendPreview(null); },
          );
        }
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
      setPhase(null);
    }
  };

  const handleToggleRelay = async (relayNum: number) => {
    if (running || !relayCodes || !isAdmin || readOnly) return;
    // CRITICAL: Check/select serial port BEFORE awaiting confirm() while still inside the click user gesture.
    const chosen = port ?? await handleSelectPort();
    if (!chosen) return;

    const on = relayCodes[relayNum] !== '1';
    const label = relayLabel(prefs.relayLabels, relayNum);
    const ok = await confirm({
      title: `${on ? 'HOLD OPEN' : 'Release'} ${label} now?`,
      action: on ? 'Hold open' : 'Release',
      color: on ? 'red' : 'blue',
      body: on
        ? `This immediately holds ${label} open over RS-232 until you release it.`
        : `This immediately releases ${label} over RS-232.`,
    });
    if (!ok) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError('');
    try {
      const result = await runWebSerialRelaysSet(gate.phoneNumber, relayNum, on, {
        port: chosen,
        baudRate,
        flowControl,
        signal: controller.signal,
        onLog: appendLog,
        onPhase: setPhase,
      });
      setRelayCodes(result.codes);
      setSummary(`${label} ${on ? 'held open' : 'released'} (cmd ${result.command}).`);
    } catch (err) {
      setError(controller.signal.aborted ? 'Operation cancelled.' : errorText(err));
    } finally {
      abortRef.current = null;
      setRunning(false);
      setPhase(null);
    }
  };

  const openableRelays = openableRelaysOf(prefs, gate.systemFamily, gate.openableRelays);
  const visibleRelays = openableRelays.filter((r) => !hiddenRelays.includes(r));
  const displayedRelays = visibleRelays.length > 0 ? visibleRelays : openableRelays;
  const changedBlocks = sendPreview ? Object.entries(sendPreview.changedBlocks).filter(([, list]) => list.length > 0) : [];
  const sendBlocked = mode === 'send' && (!isAdmin || readOnly || !canSend || !writesEnabled || previewLoading || !sendPreview);

  return (
    <>
      {confirmDialog}
      <Dialog
        open={open}
        onClose={handleClose}
        maxWidth="sm"
        fullWidth
        slotProps={{
          paper: {
            sx: {
              borderRadius: '24px',
              bgcolor: 'var(--md-surface-low)',
            },
          },
        }}
      >
        <DialogTitle sx={{ pb: 1 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <UsbIcon color="primary" />
            <Typography variant="h6" component="span" sx={{ fontWeight: 600 }}>
              {MODE_TITLES[mode]}
            </Typography>
          </Stack>
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            {!supported && (
              <Alert severity="info">
                Web Serial is not available in this browser. {LOCAL_SERIAL_UNSUPPORTED_NOTE}
              </Alert>
            )}

            {allowModeSwitch && (
              <ToggleButtonGroup
                size="small"
                exclusive
                fullWidth
                disabled={running}
                value={mode}
                aria-label="Local RS-232 operation"
                onChange={(_, next: WebSerialMode | null) => {
                  if (!next) return;
                  setMode(next);
                  setError('');
                  setSummary('');
                  setLog([]);
                  setProgress(null);
                }}
              >
                <ToggleButton value="residents">Pull residents</ToggleButton>
                <ToggleButton value="transactions">Pull activity</ToggleButton>
                <ToggleButton value="send" disabled={!isAdmin || readOnly || !canSend || !writesEnabled}>Send</ToggleButton>
                {!is1812 && <ToggleButton value="relays">Live relays</ToggleButton>}
              </ToggleButtonGroup>
            )}

            <Paper elevation={0} sx={{ p: 1.75, borderRadius: '16px', bgcolor: 'var(--md-surface-high)' }}>
              <Stack spacing={1.5}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                  <FormControl size="small" fullWidth disabled={running || !supported}>
                    <InputLabel id="web-serial-baud-label">Baud rate</InputLabel>
                    <Select
                      labelId="web-serial-baud-label"
                      label="Baud rate"
                      value={baudRate}
                      onChange={(e) => updateBaud(Number(e.target.value) as SerialBaudRate)}
                    >
                      {SERIAL_BAUDS.map((b) => (
                        <MenuItem key={b} value={b}>{b} baud</MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                  <FormControl size="small" fullWidth disabled={running || !supported}>
                    <InputLabel id="web-serial-flow-label">Flow control</InputLabel>
                    <Select
                      labelId="web-serial-flow-label"
                      label="Flow control"
                      value={flowControl}
                      onChange={(e) => updateFlow(e.target.value as SerialFlowControl)}
                    >
                      <MenuItem value="hardware">Hardware (RTS/CTS)</MenuItem>
                      <MenuItem value="none">None (3-wire cable)</MenuItem>
                    </Select>
                  </FormControl>
                </Stack>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }} useFlexGap>
                  <Chip
                    size="small"
                    icon={<UsbIcon />}
                    color={port ? 'success' : 'default'}
                    label={port ? `Selected: ${formatSerialPortLabel(port)}` : 'No serial port selected'}
                  />
                  <Button
                    size="small"
                    variant="outlined"
                    disabled={running || !supported}
                    onClick={() => { void handleSelectPort(); }}
                  >
                    {port ? 'Change port' : 'Select port'}
                  </Button>
                </Stack>
              </Stack>
            </Paper>

            {mode === 'send' && (
              <Stack spacing={1.25}>
                {!writesEnabled && (
                  <Alert severity="info">
                    {SERIES1812_WRITES_DISABLED_NOTE}
                  </Alert>
                )}
                {writesEnabled && !canSend && (
                  <Alert severity="info">
                    No unsent working-copy changes are ready to send (or there are unresolved conflicts on the Residents page).
                  </Alert>
                )}
                {writesEnabled && canSend && previewLoading && (
                  <Typography variant="body2" color="text.secondary">Loading send preview…</Typography>
                )}
                {sendPreview && (
                  <Stack spacing={1}>
                    <Alert severity="warning">
                      <strong>This changes the physical gate.</strong> {is1812 ? FULL_IMAGE_SYNC_1812_NOTE : FULL_IMAGE_SYNC_NOTE} A check pull runs immediately afterward to verify.
                    </Alert>
                    {sendPreview.changes && sendPreview.changes.length > 0 && (
                      <ChangesDiffTable changes={sendPreview.changes} fromLabel="Gate" toLabel="New" maxHeight={200} />
                    )}
                    {changedBlocks.length > 0 && (
                      <Stack spacing={0.25}>
                        {changedBlocks.map(([file, list]) => (
                          <Typography key={file} variant="caption" color="text.secondary">
                            {file}: block(s) {list.join(', ')}
                          </Typography>
                        ))}
                      </Stack>
                    )}
                  </Stack>
                )}
                {running && (phase === 'writing' || phase === 'verifying' || phase === 'committing') && (
                  <Alert severity="warning">
                    <strong>Do not disconnect the USB/RS-232 cable or close this tab until the transfer finishes.</strong>
                  </Alert>
                )}
              </Stack>
            )}

            {mode === 'relays' && (
              <Stack spacing={1.5}>
                <Typography variant="body2" color="text.secondary">
                  Reads and controls relays directly over RS-232 while plugged in. Every toggle is immediately re-read and logged to gate history.
                </Typography>
                {relayCodes && (
                  <Stack direction="row" spacing={1.25} useFlexGap sx={{ flexWrap: 'wrap' }}>
                    {displayedRelays.map((r) => {
                      const heldOpen = relayCodes[r] === '1';
                      const label = relayLabel(prefs.relayLabels, r);
                      return (
                        <Button
                          key={r}
                          variant={heldOpen ? 'contained' : 'outlined'}
                          color={heldOpen ? 'warning' : 'inherit'}
                          disabled={running || !isAdmin || readOnly}
                          onClick={() => { void handleToggleRelay(r); }}
                          sx={{
                            minWidth: 165,
                            px: 1.75,
                            py: 1.25,
                            borderRadius: '14px',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'flex-start',
                            textAlign: 'left',
                          }}
                        >
                          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                            {heldOpen ? <LockOpenOutlinedIcon fontSize="small" /> : <LockOutlinedIcon fontSize="small" color="action" />}
                            <Typography variant="subtitle2" component="span" sx={{ fontWeight: 700 }}>{label}</Typography>
                          </Stack>
                          <Typography variant="caption" sx={{ opacity: 0.85 }}>
                            {heldOpen ? 'Held open — tap to release' : 'Closed — tap to hold open'}
                          </Typography>
                        </Button>
                      );
                    })}
                  </Stack>
                )}
              </Stack>
            )}

            {(running || progress !== null) && (
              <Stack spacing={0.75}>
                <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                  <Typography variant="caption" color="text.secondary">
                    {phase ? PHASE_LABELS[phase] : progress === 100 ? 'Complete' : 'Working…'}
                  </Typography>
                  {progress !== null && (
                    <Typography variant="caption" sx={{ fontWeight: 700, color: progress === 100 ? 'success.main' : 'primary.main' }}>
                      {progress}%
                    </Typography>
                  )}
                </Stack>
                <LinearProgress
                  variant={progress !== null ? 'determinate' : 'indeterminate'}
                  value={progress ?? 0}
                  color={progress === 100 ? 'success' : 'primary'}
                  sx={{ borderRadius: 1 }}
                />
              </Stack>
            )}

            {log.length > 0 && (
              <Box
                component="pre"
                ref={logRef}
                sx={{
                  m: 0,
                  p: 1.25,
                  maxHeight: 190,
                  overflowY: 'auto',
                  borderRadius: '12px',
                  bgcolor: 'var(--md-surface-highest)',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                  fontSize: '0.75rem',
                  lineHeight: 1.45,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                {log.join('\n')}
              </Box>
            )}

            {summary && <Alert severity="success">{summary}</Alert>}
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 2.5, py: 1.75 }}>
          {running ? (
            <Button variant="outlined" color="error" onClick={handleCancel}>
              Cancel
            </Button>
          ) : (
            <Button color="inherit" onClick={handleClose}>
              Close
            </Button>
          )}
          {mode === 'relays' ? (
            <Button
              variant="contained"
              startIcon={<RefreshIcon />}
              disabled={running || !supported}
              onClick={() => { void startTransfer(); }}
              sx={{ borderRadius: '999px' }}
            >
              {relayCodes ? 'Refresh relays' : 'Connect & read relays'}
            </Button>
          ) : (
            <Button
              variant="contained"
              disabled={running || !supported || sendBlocked}
              onClick={() => { void startTransfer(); }}
              sx={{ borderRadius: '999px' }}
            >
              {mode === 'residents'
                ? 'Pull residents'
                : mode === 'transactions'
                  ? 'Pull activity'
                  : 'Confirm & Send to gate'}
            </Button>
          )}
        </DialogActions>
      </Dialog>
    </>
  );
}
