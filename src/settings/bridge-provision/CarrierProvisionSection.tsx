import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Divider,
  FormControlLabel,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { BridgeDeviceInfo } from '../../types.ts';
import { errorText, fetchGithubBridgeAppBinary, getPendingBridgeStatus } from '../../api.ts';
import { formatClaimCode } from '../../lib/shared.ts';
import { Field } from '../../panes/fields.tsx';
import type { BridgeProvisionInfo } from '../../bridge/provisioning.ts';
import type { BleOtaProgress } from '../../bridge/web-bluetooth.ts';
import { CarrierBleOtaPanel } from './CarrierBleOtaPanel.tsx';
import {
  BridgeInfoSummary,
  buildPayloadFromDraft,
  ConfigFields,
  hasConfigChanges,
  isChooserCancelled,
  isSec2LockError,
  makeInitialDraft,
  waitAbortable,
  type CarrierConnection,
  type ConfigDraft,
  type Feedback,
} from './shared.tsx';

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

export function CarrierProvisionSection({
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
          onFeedback({ severity: 'warning', text: 'This bridge is already registered to a gate.' });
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
      if (pollAbortRef.current === controller) pollAbortRef.current = null;
      if (!isStale()) setBusy(false);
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
          (p) => { if (!isStale()) setOtaProgress(p); },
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
        if (otaAbortRef.current === controller) otaAbortRef.current = null;
        if (!isStale()) setOtaBusy(false);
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
                      <TextField size="small" value={sec2User} required disabled={busy} sx={{ width: { xs: '100%', sm: 'auto' } }} onChange={(e) => setSec2User(e.target.value)} />
                    </Field>
                    <Field label="Password / secret">
                      <TextField size="small" type="password" value={sec2Pass} required disabled={busy} sx={{ width: { xs: '100%', sm: 'auto' } }} onChange={(e) => setSec2Pass(e.target.value)} />
                    </Field>
                    <Button type="submit" variant="contained" disabled={busy || !sec2User.trim() || !sec2Pass}>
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
                    <ConfigFields draft={draft} setDraft={setDraft} hasWifi={info.features.includes('wifi')} busy={busy} />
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
                          <TextField size="small" value={claimName} required disabled={busy} placeholder="Main Gate Bridge" sx={{ width: { xs: '100%', sm: 'auto' } }} slotProps={{ htmlInput: { maxLength: 64 } }} onChange={(e) => setClaimName(e.target.value)} />
                        </Field>
                        <Field label="Claim code">
                          <TextField size="small" value={claimCode} required disabled={busy} placeholder="XXXX-XXXX" sx={{ width: { xs: '100%', sm: 'auto' } }} slotProps={{ htmlInput: { maxLength: 9 } }} onChange={(e) => setClaimCode(formatClaimCode(e.target.value))} />
                        </Field>
                        <Button variant="contained" disabled={busy || !claimName.trim() || !claimCode.trim()} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined} onClick={() => { void handleSaveAndClaim(); }}>
                          {needsConfigure ? 'Save & Claim' : 'Claim bridge'}
                        </Button>
                      </Stack>
                      <FormControlLabel
                        control={<Checkbox size="small" checked={assign} disabled={busy} onChange={(e) => setAssign(e.target.checked)} />}
                        label="Switch gate to Serial Bridge after claiming"
                      />
                    </Stack>
                  </>
                )}

                {connRef.current?.flashOta && (
                  <>
                    <Divider />
                    <CarrierBleOtaPanel
                      boardVariant={info.boardVariant}
                      gatePhone={gatePhone}
                      busy={busy}
                      otaSource={otaSource}
                      setOtaSource={setOtaSource}
                      otaLocalFile={otaLocalFile}
                      setOtaLocalFile={setOtaLocalFile}
                      otaBusy={otaBusy}
                      otaStage={otaStage}
                      otaProgress={otaProgress}
                      onStart={handleBleOta}
                      onAbort={handleAbortBleOta}
                    />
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
