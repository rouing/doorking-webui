/**
 * @module web/ui/serial/WebSerialModal
 *
 * M3 Expressive dialog for Local RS-232 (Web Serial) operations:
 * - Pull Residents (`FULLHTTP.BIN`)
 * - Pull Activity (`rcv_out.bin`)
 * - Send to Gate (`FULLHTTP.BIN` + mandatory verify pull)
 * - Live Relays (`'K'` read + `'M'/'P'/'R'/'T'` toggle + audit log)
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  Button,
  ButtonGroup,
  ButtonGroupItem,
  Dialog,
  Progress,
  Select,
  SelectOption,
} from 'material/react';
import type { GateCapabilities, GateInfo, GatePrefs, SendPreview } from '../types.ts';
import {
  Alert,
  ICON_SVG,
  Icon,
  Inline,
  OverlayHost,
  Stack,
  StatusChip,
  Surface,
  Typography,
} from '../ui/index.ts';
import { api, errorText, TRANSFER_TIMEOUT_MS, type GateApi } from '../api.ts';
import { useBackLayer } from '../back.ts';
import { useConfirm } from '../Confirm.tsx';
import { Series30Error } from '@rouing/doorking-protocol/series30';
import { relayLabel } from '../format.ts';
import {
  FULL_IMAGE_SYNC_1812_NOTE,
  FULL_IMAGE_SYNC_NOTE,
  LOCAL_SERIAL_UNSUPPORTED_NOTE,
  selectSerialBaud,
  serialBaudChoices,
} from '../lib/shared.ts';
import { ChangesDiffTable } from '../panes/ChangesDiffTable.tsx';
import { OverwriteConfirmBody } from '../panes/WorkingCopyBar.tsx';
import {
  isSendVerificationMismatch,
  loadWebSerialPrefs,
  LocalRelayUnconfirmedError,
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
  capabilities?: GateCapabilities;
  canSend: boolean;
  isAdmin: boolean;
  readOnly: boolean;
  onClose: () => void;
  onSynced: (summary: string) => Promise<void> | void;
}

const SERIES1812_WRITES_DISABLED_NOTE =
  'Sending changes to 1812 gates is currently disabled on this server.';

const MODE_TITLES: Record<WebSerialMode, string> = {
  residents: 'Pull residents via Local RS-232',
  transactions: 'Pull activity via Local RS-232',
  send: 'Send to gate via Local RS-232',
  relays: 'Live relays via Local RS-232',
};

function isWebSerialMode(value: string): value is WebSerialMode {
  return (
    value === 'residents' || value === 'transactions' || value === 'send' || value === 'relays'
  );
}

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
  capabilities,
  canSend,
  isAdmin,
  readOnly,
  onClose,
  onSynced,
}: WebSerialModalProps) {
  const supported = isWebSerialSupported();
  const caps = capabilities ?? gate.capabilities;
  const is1812 = caps.systemFamily === 'series1812';
  const localRelaysAllowed = caps.localRelays;
  const { bauds: offeredBauds, defaultBaud } = serialBaudChoices(caps);
  const baudChoicesRef = useRef({ offeredBauds, defaultBaud });
  baudChoicesRef.current = { offeredBauds, defaultBaud };
  const writesEnabled = caps.writesEnabled;
  const effectiveInitialMode: WebSerialMode =
    !localRelaysAllowed && initialMode === 'relays' ? 'residents' : initialMode;
  const [mode, setMode] = useState<WebSerialMode>(effectiveInitialMode);
  const [baudRate, setBaudRate] = useState<SerialBaudRate | null>(() => {
    const saved = loadWebSerialPrefs(gate.phoneNumber, gate.serialBaud, gate.systemFamily).baudRate;
    return selectSerialBaud(saved, offeredBauds, defaultBaud);
  });
  const hasAllowedBaud = baudRate !== null && offeredBauds.some((b) => b === baudRate);
  const [flowControl, setFlowControl] = useState<SerialFlowControl>(
    () => loadWebSerialPrefs(gate.phoneNumber, gate.serialBaud, gate.systemFamily).flowControl,
  );
  const [port, setPort] = useState<SerialPort | null>(null);
  const [running, setRunning] = useState(false);
  const [phase, setPhase] = useState<LocalSyncPhase | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [oobError, setOobError] = useState('');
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
    setBaudRate(
      selectSerialBaud(
        saved.baudRate,
        baudChoicesRef.current.offeredBauds,
        baudChoicesRef.current.defaultBaud,
      ),
    );
    setFlowControl(saved.flowControl);
    setError('');
    setOobError('');
    setSummary('');
    setLog([]);
    setProgress(null);
    setPhase(null);
    setRelayCodes(null);
    setSendPreview(null);

    if (supported) {
      let alive = true;
      void getGrantedSerialPorts().then((ports) => {
        const first = ports[0];
        if (alive && first) setPort((cur) => cur ?? first);
      });
      return () => {
        alive = false;
      };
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
    void gapi<SendPreview>('GET', '/send', undefined, { timeoutMs: TRANSFER_TIMEOUT_MS })
      .then(
        (preview) => {
          if (alive) setSendPreview(preview);
        },
        (err) => {
          if (alive) setError(errorText(err));
        },
      )
      .finally(() => {
        if (alive) setPreviewLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, mode, canSend, readOnly, isAdmin, writesEnabled, gapi]);

  // Fetch per-user hiddenRelays when in 'relays' mode.
  useEffect(() => {
    if (!open || mode !== 'relays') return;
    let alive = true;
    void api<{ hiddenRelays?: Record<string, number[]> }>('GET', '/api/me').then(
      (me) => {
        if (alive) setHiddenRelays(me.hiddenRelays?.[gate.phoneNumber] ?? []);
      },
      () => {
        if (alive) setHiddenRelays([]);
      },
    );
    return () => {
      alive = false;
    };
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
    if (baudRate !== null && offeredBauds.some((b) => b === baudRate)) {
      saveWebSerialPrefs(gate.phoneNumber, { baudRate, flowControl: next });
    }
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
    return false;
  });

  const runWithPort = async (
    chosen: SerialPort,
    action: (commonOpts: {
      port: SerialPort;
      baudRate: SerialBaudRate;
      flowControl: SerialFlowControl;
      signal: AbortSignal;
      onLog: (line: string) => void;
      onPhase: (phase: LocalSyncPhase | null) => void;
      onProgress: (percent: number | null) => void;
    }) => Promise<void>,
    isSend = false,
  ) => {
    if (baudRate === null || !offeredBauds.some((b) => b === baudRate)) {
      setError('No serial baud rate is available for this gate.');
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError('');
    setOobError('');
    setSummary('');
    setLog([]);
    setProgress(null);

    try {
      await action({
        port: chosen,
        baudRate,
        flowControl,
        signal: controller.signal,
        onLog: appendLog,
        onPhase: setPhase,
        onProgress: setProgress,
      });
    } catch (err) {
      if (controller.signal.aborted) {
        setError('Operation cancelled.');
        return;
      }
      if (err instanceof Series30Error && err.code === 'BOARD_CHANGED_OUT_OF_BAND') {
        setOobError(err.message);
        return;
      }
      setError(errorText(err));
      if (isSend && isSendVerificationMismatch(err)) {
        // Server already ran applyResidentsPull on verification mismatch; sync UI state & preview.
        try {
          await onSynced?.('Send verification mismatch; refreshed working copy from gate.');
        } catch {
          /* keep the 409 error visible */
        }
        void gapi<SendPreview>('GET', '/send', undefined, { timeoutMs: TRANSFER_TIMEOUT_MS }).then(
          (preview) => {
            setSendPreview(preview);
          },
          () => {
            setSendPreview(null);
          },
        );
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
      setPhase(null);
    }
  };

  const refreshSendPreview = () => {
    void gapi<SendPreview>('GET', '/send', undefined, { timeoutMs: TRANSFER_TIMEOUT_MS }).then(
      (preview) => {
        setSendPreview(preview);
      },
      () => {
        setSendPreview(null);
      },
    );
  };

  const startTransfer = async () => {
    if (running || !supported || !hasAllowedBaud) return;
    // CRITICAL: requestSerialPort() MUST run before any api() call to preserve transient user gesture.
    const chosen = await ensurePortInGesture();
    if (!chosen) return;

    await runWithPort(
      chosen,
      async (commonOpts) => {
        if (mode === 'residents' || mode === 'transactions') {
          const reply = await runWebSerialPull(gate.phoneNumber, mode, commonOpts);
          setSummary(
            reply.summary || (mode === 'residents' ? 'Residents pulled.' : 'Activity pulled.'),
          );
          await onSynced(reply.summary || 'Local RS-232 sync completed.');
          return;
        }
        if (mode === 'send') {
          const reply = await runWebSerialSend(gate.phoneNumber, {
            ...commonOpts,
            expectedChangedBlocks: sendPreview?.changedBlocks,
          });
          setSummary(reply.summary || 'Working copy sent and verified.');
          await onSynced(reply.summary || 'Local RS-232 send verified.');
          return;
        }
        const codes = await runWebSerialRelaysRead(commonOpts);
        setRelayCodes(codes);
      },
      mode === 'send',
    );
  };

  const handleOobPull = async () => {
    if (running || !supported || !hasAllowedBaud) return;
    const chosen = await ensurePortInGesture();
    if (!chosen) return;
    await runWithPort(chosen, async (commonOpts) => {
      const reply = await runWebSerialPull(gate.phoneNumber, 'residents', commonOpts);
      setSummary(reply.summary || 'Residents pulled.');
      await onSynced(reply.summary || 'Local RS-232 sync completed.');
      if (mode === 'send') refreshSendPreview();
    });
  };

  const handleOobOverwrite = async () => {
    if (running || !supported || !hasAllowedBaud || !isAdmin || readOnly) return;
    // CRITICAL: Ensure port is selected before awaiting confirm() while inside the click gesture.
    const chosen = await ensurePortInGesture();
    if (!chosen) return;
    const ok = await confirm({
      title: 'Overwrite changes on the gate?',
      action: 'Overwrite anyway',
      color: 'red',
      body: <OverwriteConfirmBody />,
    });
    if (!ok) return;
    await runWithPort(
      chosen,
      async (commonOpts) => {
        const reply = await runWebSerialSend(gate.phoneNumber, {
          ...commonOpts,
          expectedChangedBlocks: sendPreview?.changedBlocks,
          forceOverwrite: true,
        });
        setSummary(reply.summary || 'Working copy sent and verified.');
        await onSynced(reply.summary || 'Local RS-232 send verified.');
      },
      true,
    );
  };

  const handleToggleRelay = async (relayNum: number) => {
    if (running || !relayCodes || !isAdmin || readOnly || !hasAllowedBaud || baudRate === null)
      return;
    // CRITICAL: Check/select serial port BEFORE awaiting confirm() while still inside the click user gesture.
    const chosen = port ?? (await handleSelectPort());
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
    setSummary('');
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
      if (err instanceof LocalRelayUnconfirmedError) {
        setRelayCodes(err.codes ?? null);
        setError(err.message);
      } else if (controller.signal.aborted) {
        setError('Operation cancelled.');
      } else {
        setError(errorText(err));
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
      setPhase(null);
    }
  };

  const openableRelays = gate.openableRelays;
  const visibleRelays = openableRelays.filter((r) => !hiddenRelays.includes(r));
  const displayedRelays = visibleRelays.length > 0 ? visibleRelays : openableRelays;
  const changedBlocks = sendPreview
    ? Object.entries(sendPreview.changedBlocks).filter(([, list]) => list.length > 0)
    : [];
  const profileBlockers = sendPreview?.profileBlockers ?? [];
  const sendBlocked =
    mode === 'send' &&
    (!isAdmin ||
      readOnly ||
      !canSend ||
      !writesEnabled ||
      previewLoading ||
      !sendPreview ||
      profileBlockers.length > 0);

  const progressLabel = phase ? PHASE_LABELS[phase] : progress === 100 ? 'Complete' : 'Working…';

  return (
    <>
      {confirmDialog}
      <OverlayHost open={open}>
        <Dialog
          open
          size="medium"
          className="dk-dialog-wide"
          style={{ '--dk-dialog-max-width': '640px' } as CSSProperties}
          divider
          noCloseOnScrimClick
          onCancel={(event) => {
            if (running) event.preventDefault();
          }}
          onClose={handleClose}
          headline={
            <Inline gap={8} align="center">
              <Icon name="usb" size={22} style={{ color: 'var(--mtrl-sys-color-primary)' }} />
              <span>{MODE_TITLES[mode]}</span>
            </Inline>
          }
          actions={
            <>
              {running ? (
                <Button variant="tonal" className="dk-tone-error" onClick={handleCancel}>
                  Cancel
                </Button>
              ) : (
                <Button variant="text" onClick={handleClose}>
                  Close
                </Button>
              )}
              {mode === 'relays' ? (
                <Button
                  variant="filled"
                  icon={ICON_SVG.refresh}
                  loading={running}
                  disabled={running || !supported || !hasAllowedBaud}
                  onClick={() => {
                    void startTransfer();
                  }}
                >
                  {relayCodes ? 'Refresh relays' : 'Connect & read relays'}
                </Button>
              ) : (
                <Button
                  variant="filled"
                  loading={running}
                  disabled={running || !supported || !hasAllowedBaud || sendBlocked}
                  onClick={() => {
                    void startTransfer();
                  }}
                >
                  {mode === 'residents'
                    ? 'Pull residents'
                    : mode === 'transactions'
                      ? 'Pull activity'
                      : 'Confirm & Send to gate'}
                </Button>
              )}
            </>
          }
        >
          <Stack gap={16}>
            {!supported && (
              <Alert severity="info">
                Web Serial is not available in this browser. {LOCAL_SERIAL_UNSUPPORTED_NOTE}
              </Alert>
            )}
            {supported && !hasAllowedBaud && (
              <Alert severity="warning">No serial baud rate is available for this gate.</Alert>
            )}

            {allowModeSwitch && (
              <ButtonGroup
                kind="connected"
                selection="single"
                required
                equalWidth
                size="s"
                disabled={running}
                value={mode}
                ariaLabel="Local RS-232 operation"
                onChange={(event) => {
                  const next = event.detail.value;
                  if (typeof next !== 'string' || !isWebSerialMode(next)) return;
                  if (next === 'relays' && !localRelaysAllowed) return;
                  setMode(next);
                  setError('');
                  setOobError('');
                  setSummary('');
                  setLog([]);
                  setProgress(null);
                }}
              >
                <ButtonGroupItem value="residents" label="Pull residents" />
                <ButtonGroupItem value="transactions" label="Pull activity" />
                <ButtonGroupItem
                  value="send"
                  label="Send"
                  disabled={!isAdmin || readOnly || !canSend || !writesEnabled}
                />
                {localRelaysAllowed && <ButtonGroupItem value="relays" label="Live relays" />}
              </ButtonGroup>
            )}

            <Surface level={4} pad={14} radius="lg">
              <Stack gap={12}>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                    gap: 12,
                  }}
                >
                  <Select
                    variant="filled"
                    label="Baud rate"
                    value={baudRate !== null ? String(baudRate) : ''}
                    disabled={running || !supported || offeredBauds.length === 0}
                    onChange={(event) => {
                      const next = Number(event.detail.value);
                      const chosen = offeredBauds.find((b) => b === next);
                      if (chosen !== undefined) updateBaud(chosen);
                    }}
                  >
                    {offeredBauds.map((b) => (
                      <SelectOption key={b} value={String(b)} label={`${b} baud`} />
                    ))}
                  </Select>
                  <Select
                    variant="filled"
                    label="Flow control"
                    value={flowControl}
                    disabled={running || !supported}
                    onChange={(event) => {
                      const next = event.detail.value;
                      if (next === 'hardware' || next === 'none') updateFlow(next);
                    }}
                  >
                    <SelectOption value="hardware" label="Hardware (RTS/CTS)" />
                    <SelectOption value="none" label="None (3-wire cable)" />
                  </Select>
                </div>
                <Inline gap={8} wrap align="center" justify="space-between">
                  <StatusChip
                    size="sm"
                    icon="usb"
                    tone={port ? 'success' : 'neutral'}
                    label={
                      port ? `Selected: ${formatSerialPortLabel(port)}` : 'No serial port selected'
                    }
                  />
                  <Button
                    size="s"
                    variant="tonal"
                    disabled={running || !supported}
                    onClick={() => {
                      void handleSelectPort();
                    }}
                  >
                    {port ? 'Change port' : 'Select port'}
                  </Button>
                </Inline>
              </Stack>
            </Surface>

            {mode === 'send' && (
              <Stack gap={10}>
                {!writesEnabled && <Alert severity="info">{SERIES1812_WRITES_DISABLED_NOTE}</Alert>}
                {writesEnabled && !canSend && (
                  <Alert severity="info">
                    No unsent working-copy changes are ready to send (or there are unresolved
                    conflicts on the Residents page).
                  </Alert>
                )}
                {writesEnabled && canSend && previewLoading && (
                  <Typography variant="bodyMedium" tone="muted">
                    Loading send preview…
                  </Typography>
                )}
                {sendPreview && (
                  <Stack gap={8}>
                    <Alert severity="warning">
                      <strong>This changes the physical gate.</strong>{' '}
                      {is1812 ? FULL_IMAGE_SYNC_1812_NOTE : FULL_IMAGE_SYNC_NOTE} A check pull runs
                      immediately afterward to verify.
                    </Alert>
                    {profileBlockers.length > 0 && (
                      <Alert severity="error">
                        <Stack gap={4}>
                          <strong>Send blocked by gate profile restrictions:</strong>
                          <ChangesDiffTable
                            changes={profileBlockers}
                            fromLabel="Gate"
                            toLabel="New"
                            maxHeight={180}
                          />
                        </Stack>
                      </Alert>
                    )}
                    {sendPreview.changes && sendPreview.changes.length > 0 && (
                      <ChangesDiffTable
                        changes={sendPreview.changes}
                        fromLabel="Gate"
                        toLabel="New"
                        maxHeight={200}
                      />
                    )}
                    {changedBlocks.length > 0 && (
                      <Stack gap={2}>
                        {changedBlocks.map(([file, list]) => (
                          <Typography key={file} variant="bodySmall" tone="muted">
                            {file}: block(s) {list.join(', ')}
                          </Typography>
                        ))}
                      </Stack>
                    )}
                  </Stack>
                )}
                {running &&
                  (phase === 'writing' || phase === 'verifying' || phase === 'committing') && (
                    <Alert severity="warning">
                      <strong>
                        Do not disconnect the USB/RS-232 cable or close this tab until the transfer
                        finishes.
                      </strong>
                    </Alert>
                  )}
              </Stack>
            )}

            {mode === 'relays' && (
              <Stack gap={12}>
                <Typography variant="bodyMedium" tone="muted">
                  Reads and controls relays directly over RS-232 while plugged in. Every toggle is
                  immediately re-read and logged to gate history.
                </Typography>
                {relayCodes && (
                  <Inline gap={10} wrap>
                    {displayedRelays.map((r) => {
                      const heldOpen = relayCodes[r] === '1';
                      const label = relayLabel(prefs.relayLabels, r);
                      return (
                        <Button
                          key={r}
                          variant={heldOpen ? 'filled' : 'tonal'}
                          shape="square"
                          size="m"
                          className={heldOpen ? 'dk-tone-warning' : undefined}
                          disabled={running || !isAdmin || readOnly}
                          onClick={() => {
                            void handleToggleRelay(r);
                          }}
                          style={{ minWidth: 165 }}
                        >
                          <Inline gap={8} align="center" as="span">
                            <Icon name={heldOpen ? 'lockOpenOutlined' : 'lockOutlined'} size={18} />
                            <span
                              style={{
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'flex-start',
                                textAlign: 'left',
                                lineHeight: 1.25,
                              }}
                            >
                              <Typography
                                as="span"
                                variant="titleSmall"
                                style={{ fontWeight: 700 }}
                              >
                                {label}
                              </Typography>
                              <Typography as="span" variant="bodySmall" style={{ opacity: 0.85 }}>
                                {heldOpen
                                  ? 'Held open — tap to release'
                                  : 'Closed — tap to hold open'}
                              </Typography>
                            </span>
                          </Inline>
                        </Button>
                      );
                    })}
                  </Inline>
                )}
              </Stack>
            )}

            {(running || progress !== null) && (
              <Stack gap={6}>
                <Inline gap={8} align="center" justify="space-between">
                  <Typography variant="bodySmall" tone="muted">
                    {progressLabel}
                  </Typography>
                  {progress !== null && (
                    <Typography
                      variant="labelMedium"
                      tone={progress === 100 ? 'success' : 'primary'}
                      tabularNums
                      style={{ fontWeight: 700 }}
                    >
                      {progress}%
                    </Typography>
                  )}
                </Inline>
                {progress !== null ? (
                  <Progress
                    key={progress === 100 ? 'complete' : 'determinate'}
                    variant="linear"
                    value={progress}
                    max={100}
                    indeterminate={false}
                    ariaLabel="Serial transfer progress"
                    className={progress === 100 ? 'dk-tone-success' : undefined}
                  />
                ) : (
                  <Progress
                    key="indeterminate"
                    variant="linear"
                    indeterminate
                    ariaLabel="Serial transfer progress"
                  />
                )}
              </Stack>
            )}

            {log.length > 0 && (
              <Surface level={4} pad={0} radius="md">
                <pre
                  ref={logRef}
                  style={{
                    margin: 0,
                    padding: 10,
                    maxHeight: 190,
                    overflowY: 'auto',
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                    fontSize: '0.75rem',
                    lineHeight: 1.45,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  }}
                >
                  {log.join('\n')}
                </pre>
              </Surface>
            )}

            {summary && <Alert severity="success">{summary}</Alert>}
            {oobError && (
              <Alert severity="error" role="alert">
                <Stack gap={8}>
                  <Typography variant="bodyMedium">{oobError}</Typography>
                  <Inline gap={8} wrap>
                    <Button
                      size="s"
                      variant="tonal"
                      disabled={running || !supported}
                      onClick={() => {
                        void handleOobPull();
                      }}
                    >
                      Pull
                    </Button>
                    {isAdmin && !readOnly && (
                      <Button
                        size="s"
                        variant="filled"
                        className="dk-tone-error"
                        disabled={running || !supported}
                        onClick={() => {
                          void handleOobOverwrite();
                        }}
                      >
                        Overwrite anyway
                      </Button>
                    )}
                  </Inline>
                </Stack>
              </Alert>
            )}
            {error && !oobError && <Alert severity="error">{error}</Alert>}
          </Stack>
        </Dialog>
      </OverlayHost>
    </>
  );
}
