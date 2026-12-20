import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  LinearProgress,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { BridgeDeviceInfo, ConnType, GateLogin, TransportsInfo } from '../../types.ts';
import { errorText, type GateApi } from '../../api.ts';
import {
  CONN_TYPE_HELP, CONN_TYPE_LABELS, connTypeOptions, DEFAULT_CONN_TYPE, defaultNetPortFor, DEFAULT_SERIAL_BAUD, EMPTY_GATE_LINK_FORM, formatBoardVariant,
  formatKeySource, gateLoginPayload, isClientConnType, isDirectConnType, liveRelaysSupported, LOCAL_SERIAL_UNSUPPORTED_NOTE, SERIAL_BAUDS,
} from '../../lib/shared.ts';
import { loadWebSerialPrefs, runWebSerialLoginVerify, saveWebSerialPrefs } from '../../serial/local-sync.ts';
import { isWebSerialSupported, requestSerialPort, type SerialBaudRate, type SerialFlowControl } from '../../serial/web-serial-stream.ts';
import { Choice, Field } from '../../panes/fields.tsx';
import { useConfirm } from '../../Confirm.tsx';

interface GateLoginCardProps {
  gapi: GateApi;
  transports?: TransportsInfo;
  onJobStarted: () => void;
  onConnTypeCheckStarted?: () => void; // a connection type change started its checking pull (instead of onJobStarted)
  phone: string;
  onChange?: () => void; // reloads gate session metadata after synchronous connType/baud updates
}

/**
 * The editable fields of a saved gate connection (the password and master code start empty: blank keeps the saved ones).
 *
 * @param login - The saved connection.
 * @returns Computed result.
 */
const loginForm = (login: GateLogin) => ({
  ...EMPTY_GATE_LINK_FORM,
  masterCode: '',
  dksUser: login.dksUser,
  dksPhone: login.dksPhone ?? '',
  netHost: login.netHost ?? '',
  netPort: String(login.netPort ?? defaultNetPortFor(login.systemFamily)),
  serialDevice: login.serialDevice ?? '',
  serialBaud: String(login.serialBaud ?? DEFAULT_SERIAL_BAUD),
  bridgeDevice: login.bridge?.id ?? '',
});

/**
 * The gate's connection (admins): its connection type, the DKS login and System Phone (DKS Cloud) or the direct-link
 * target (network host and port, serial device and baud rate), and the master code. A new DKS login is checked with
 * DKS Cloud before it is saved; a new master code, connection type or target is checked by pulling residents with it
 * and saved only when that works. The password and master code are never shown.
 *
 * @param props - Component props.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param [props.transports] - The direct links the server allows (from the session).
 * @param props.onJobStarted - On job started.
 * @param [props.onConnTypeCheckStarted] - On a connection type check started.
 * @returns Rendered React element.
 */
export function GateLoginCard({ phone, gapi, transports, onJobStarted, onConnTypeCheckStarted, onChange }: GateLoginCardProps) {
  const [login, setLogin] = useState<GateLogin | null>(null);
  const [form, setForm] = useState({ ...EMPTY_GATE_LINK_FORM, masterCode: '' });
  const [connType, setConnType] = useState<ConnType>(DEFAULT_CONN_TYPE);
  const [flowControl, setFlowControl] = useState<SerialFlowControl>(() => loadWebSerialPrefs(phone).flowControl);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [serialLog, setSerialLog] = useState<string[]>([]);
  const [serialProgress, setSerialProgress] = useState<number | null>(null);
  const [availableBridges, setAvailableBridges] = useState<BridgeDeviceInfo[]>([]);
  const [bridgeStatus, setBridgeStatus] = useState<{ bridge: BridgeDeviceInfo | null; serialBaudWarning?: string } | null>(null);
  const [bridgeBusy, setBridgeBusy] = useState(false);
  const [confirmDialog, confirm] = useConfirm();
  const abortRef = useRef<AbortController | null>(null);
  const reqId = useRef(0);
  const load = useCallback(async () => {
    const id = ++reqId.current;
    try {
      const reply = await gapi<GateLogin>('GET', '/login');
      let nextBridge: { bridge: BridgeDeviceInfo | null; serialBaudWarning?: string } | null = null;
      if (reply.connType === 'serial_bridge') {
        nextBridge = await gapi<{ bridge: BridgeDeviceInfo | null; serialBaudWarning?: string }>('GET', '/bridge')
          .catch(() => ({ bridge: reply.bridge ?? null }));
      }
      if (reqId.current === id) {
        setLogin(reply);
        setForm(loginForm(reply));
        setConnType(reply.connType ?? DEFAULT_CONN_TYPE);
        setFlowControl(loadWebSerialPrefs(phone, reply.serialBaud, reply.systemFamily).flowControl);
        setBridgeStatus(nextBridge);
        setError('');
      }
    } catch (err) {
      if (reqId.current === id) setError(errorText(err));
    }
  }, [gapi, phone]);
  useEffect(() => {
    void load();
    return () => { reqId.current++; };
  }, [load]);
  const loadAvailableBridges = useCallback(async () => {
    if (transports?.bridgeEnabled === false) return;
    try {
      const reply = await gapi<{ bridges: BridgeDeviceInfo[] }>('GET', '/bridges');
      setAvailableBridges(reply.bridges.filter((b) => b.state !== 'revoked' && b.revokedAt === null));
    } catch {
      // Keep currently assigned bridge selectable even if list cannot be loaded.
    }
  }, [gapi, transports?.bridgeEnabled]);
  useEffect(() => {
    if (connType === 'serial_bridge') void loadAvailableBridges();
  }, [connType, loadAvailableBridges]);
  const savedConnType = login?.connType ?? DEFAULT_CONN_TYPE;
  const connTypeChanged = Boolean(login) && connType !== savedConnType;
  const direct = isDirectConnType(connType);
  const client = isClientConnType(connType);
  const webSerialSupported = isWebSerialSupported();
  const changingMasterOnLocalSerial = client && Boolean(form.masterCode.trim());
  const allowedPorts = transports?.allowedPorts ?? [];
  const activeBridge = bridgeStatus?.bridge ?? (savedConnType === 'serial_bridge' ? login?.bridge ?? null : null);
  const serialBaudWarning = bridgeStatus?.serialBaudWarning;
  const bridgeChoices: BridgeDeviceInfo[] = [
    ...(login?.bridge ? [login.bridge] : []),
    ...availableBridges.filter((b) => b.id !== login?.bridge?.id && b.state !== 'revoked' && b.revokedAt === null),
  ];
  const bridgeSelectOptions: readonly (readonly [string, string])[] = bridgeChoices.length === 0
    ? [['', 'No bridges registered for this gate']]
    : [
        ...(!form.bridgeDevice ? [['', 'Select a bridge device…'] as const] : []),
        ...bridgeChoices.map((b) => [
          b.id,
          `${b.name} (${b.displayId}) · ${b.online ? 'Online' : 'Offline'} · ${formatBoardVariant(b.boardVariant)}${b.state === 'revoked' ? ' · Revoked' : ''}`,
        ] as const),
      ];
  const showWifiRssi = Boolean(activeBridge?.features?.includes('wifi')) && activeBridge?.wifiRssi != null;
  const canIdentifyLed = Boolean(activeBridge?.features?.includes('identify_led'));
  const liveRelays = liveRelaysSupported(login);
  const set = (key: keyof typeof form, value: string) => setForm((prev) => ({ ...prev, [key]: value }));
  const identifyBridge = async () => {
    if (bridgeBusy || !activeBridge) return;
    setError('');
    setInfo('');
    setBridgeBusy(true);
    try {
      await gapi<{ ok: boolean; ledSupported?: boolean }>('POST', `/bridges/${encodeURIComponent(activeBridge.id)}/identify`, {});
      setInfo('Identify LED triggered on bridge.');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBridgeBusy(false);
    }
  };
  const revokeBridge = async () => {
    if (bridgeBusy || !activeBridge || activeBridge.state === 'revoked') return;
    const ok = await confirm({
      title: `Revoke ${activeBridge.name}?`,
      body: 'Revoking immediately disconnects this bridge, stops any running job, and prevents it from reconnecting until it is forgotten and re-claimed. This gate will keep referencing it until you select another bridge or connection.',
      action: 'Revoke bridge',
      color: 'red',
    });
    if (!ok) return;
    setError('');
    setInfo('');
    setBridgeBusy(true);
    try {
      const reply = await gapi<{ ok?: boolean; bridge?: BridgeDeviceInfo }>('POST', `/bridges/${encodeURIComponent(activeBridge.id)}/revoke`, { confirm: true });
      setBridgeStatus((prev) => ({
        ...prev,
        bridge: reply.bridge ?? { ...activeBridge, state: 'revoked', online: false },
      }));
      setInfo('Bridge revoked.');
      await load();
      await loadAvailableBridges();
      onChange?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBridgeBusy(false);
    }
  };
  const save = async () => {
    if (busy) return;
    setError('');
    const baudRate: SerialBaudRate = Number(form.serialBaud) === 9600 ? 9600 : 19200;

    if (client) {
      const prevPrefs = loadWebSerialPrefs(phone, login?.serialBaud, login?.systemFamily);
      const flowChanged = prevPrefs.flowControl !== flowControl;
      const newMasterCode = form.masterCode.trim();
      if (newMasterCode) {
        if (!webSerialSupported) {
          setError(`Verifying a new master code over Local RS-232 requires desktop Chrome/Edge/Opera. ${LOCAL_SERIAL_UNSUPPORTED_NOTE}`);
          return;
        }
        if (!/^\d{4}$/.test(newMasterCode)) {
          setError('Master code must be 4 digits.');
          return;
        }
        // CRITICAL: requestSerialPort() must be called directly inside the click handler before any await!
        let port: SerialPort;
        try {
          port = await requestSerialPort();
        } catch (err) {
          const name = (err as { name?: string } | null)?.name;
          if (name !== 'NotFoundError') setError(errorText(err));
          return;
        }
        const controller = new AbortController();
        abortRef.current = controller;
        setBusy(true);
        setSerialLog([]);
        setSerialProgress(null);
        setInfo('Pulling from gate over Local RS-232 to verify master code…');
        try {
          await runWebSerialLoginVerify(phone, {
            port,
            baudRate,
            flowControl,
            masterCode: newMasterCode,
            systemFamily: login?.systemFamily,
            signal: controller.signal,
            onLog: (line) => setSerialLog((prev) => [...prev.slice(-199), line]),
            onProgress: setSerialProgress,
          });
          saveWebSerialPrefs(phone, { baudRate, flowControl });
          setInfo('Local RS-232 connection and master code verified and saved.');
          await load();
          onChange?.();
        } catch (err) {
          setInfo('');
          setError(controller.signal.aborted ? 'Verification cancelled.' : `Not saved: ${errorText(err)}`);
        } finally {
          abortRef.current = null;
          setBusy(false);
        }
        return;
      }

      // Switching TO local_serial with unchanged master code, or updating serialBaud only: synchronous PUT /login.
      setBusy(true);
      setInfo('Saving Local RS-232 settings…');
      try {
        const reply = await gapi<{ changed?: boolean; checking?: boolean }>('PUT', '/login', gateLoginPayload(form, connType, savedConnType));
        saveWebSerialPrefs(phone, { baudRate, flowControl });
        setInfo(reply.changed || flowChanged ? 'Local RS-232 connection saved.' : 'Nothing changed.');
        await load();
        onChange?.();
      } catch (err) {
        setInfo('');
        setError(`Not saved: ${errorText(err)}`);
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    setInfo(direct ? 'Checking the gate connection…' : 'Checking with DKS Cloud…');
    const requested = connType;
    const changingConnType = connTypeChanged;
    const checked = [form.masterCode && 'master code', changingConnType && 'connection type'].filter(Boolean).join(' and ');
    try {
      const reply = await gapi<{ changed?: boolean; checking?: boolean }>('PUT', '/login', gateLoginPayload(form, requested, savedConnType));
      setInfo(reply.checking ? `Checking the new ${checked || 'settings'} with a residents pull. It is saved when the pull succeeds (see Gate connection).`
        : reply.changed ? 'DKS login saved.' : 'Nothing changed.');
      if (reply.checking) {
        (changingConnType && onConnTypeCheckStarted ? onConnTypeCheckStarted : onJobStarted)();
        setForm((prev) => ({ ...prev, dksPassword: '', masterCode: '' }));
      } else {
        await load();
        if (reply.changed) onChange?.();
      }
    } catch (err) {
      setInfo('');
      setError(`Not saved: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        {client
          ? 'Connects directly from a desktop Chromium browser via Web Serial (no DKS Cloud login). Leave the master code empty to keep the saved one.'
          : direct
            ? 'The direct link, master code and connection type this gate\'s pulls, sends, relay changes and scheduled transfers use, for every user of the gate. Leave the master code empty to keep the saved one.'
            : 'The DKS Cloud login, master code and connection type this gate\'s pulls, sends, relay changes and scheduled transfers use, for every user of the gate. Leave the password and master code empty to keep the saved ones.'}
      </Typography>
      {login && !login.dksPasswordSet && !direct && !client && (
        <Alert severity="warning">No DKS login saved yet: pulls and sends fail until you set one.</Alert>
      )}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' }, gap: 2 }}>
        <Box sx={{ gridColumn: '1 / -1' }}>
          <Field label="Connection type" help="connType">
            <Choice
              value={connType}
              ariaLabel="Connection type"
              disabled={busy || !login}
              options={connTypeOptions(transports, savedConnType, true, login?.capabilities?.allowedConnTypes ?? login?.systemFamily).map((type) => [type, CONN_TYPE_LABELS[type]] as const)}
              onChange={(next) => {
                setConnType(next as ConnType);
                setError('');
                setInfo('');
                setSerialLog([]);
                setSerialProgress(null);
              }}
            />
            <Typography variant="caption" color="text.secondary">{CONN_TYPE_HELP[connType]}</Typography>
          </Field>
        </Box>
        {connType === 'network_tcp' && (
          <>
            <Field label="Host / IP">
              <TextField
                size="small"
                value={form.netHost}
                autoComplete="off"
                slotProps={{ htmlInput: { 'aria-label': 'Host / IP' } }}
                onChange={(event) => set('netHost', event.target.value)}
              />
            </Field>
            <Field label="Port">
              <TextField
                size="small"
                value={form.netPort}
                placeholder={String(defaultNetPortFor(login?.systemFamily))}
                helperText={allowedPorts.length > 0 ? `Allowed: ${allowedPorts.join(', ')}` : `Default: ${defaultNetPortFor(login?.systemFamily)}`}
                slotProps={{ htmlInput: { inputMode: 'numeric', 'aria-label': 'Port' } }}
                onChange={(event) => set('netPort', event.target.value)}
              />
            </Field>
          </>
        )}
        {connType === 'rs232' && (
          <>
            <Field label="Serial device">
              <TextField
                size="small"
                value={form.serialDevice}
                autoComplete="off"
                placeholder="/dev/ttyUSB0 or COM3"
                slotProps={{ htmlInput: { 'aria-label': 'Serial device' } }}
                onChange={(event) => set('serialDevice', event.target.value)}
              />
            </Field>
            <Field label="Baud rate">
              <Choice
                value={form.serialBaud}
                ariaLabel="Baud rate"
                disabled={busy}
                options={SERIAL_BAUDS.map((baud) => String(baud))}
                onChange={(next) => set('serialBaud', next)}
              />
            </Field>
          </>
        )}
        {connType === 'serial_bridge' && (
          <Box sx={{ gridColumn: { xs: '1 / -1', sm: 'span 2' } }}>
            <Field label="Bridge device">
              <Choice
                value={form.bridgeDevice ?? ''}
                ariaLabel="Bridge device"
                disabled={busy || bridgeChoices.length === 0}
                options={bridgeSelectOptions}
                onChange={(next) => set('bridgeDevice', next)}
              />
              {bridgeChoices.length === 0 && (
                <Typography variant="caption" color="text.secondary">
                  Register a bridge in System Settings → Bridge devices below.
                </Typography>
              )}
            </Field>
          </Box>
        )}
        {client && (
          <>
            <Field label="Baud rate">
              <Choice
                value={form.serialBaud}
                ariaLabel="Baud rate"
                disabled={busy}
                options={SERIAL_BAUDS.map((baud) => [String(baud), `${baud} baud`] as const)}
                onChange={(next) => set('serialBaud', next)}
              />
            </Field>
            <Field label="Flow control (this browser)">
              <Choice
                value={flowControl}
                ariaLabel="Flow control"
                disabled={busy}
                options={[['hardware', 'Hardware (RTS/CTS)'], ['none', 'None (3-wire cable)']] as const}
                onChange={(next) => setFlowControl(next as SerialFlowControl)}
              />
            </Field>
          </>
        )}
        {!direct && !client && (
          <>
            <Field label="DKS user">
              <TextField
                size="small"
                value={form.dksUser}
                autoComplete="off"
                slotProps={{ htmlInput: { 'aria-label': 'DKS user' } }}
                onChange={(event) => set('dksUser', event.target.value)}
              />
            </Field>
            <Field label="DKS password">
              <TextField
                size="small"
                type="password"
                value={form.dksPassword}
                autoComplete="new-password"
                placeholder={login && login.dksPasswordSet ? 'saved (leave empty to keep)' : ''}
                slotProps={{ htmlInput: { 'aria-label': 'DKS password' } }}
                onChange={(event) => set('dksPassword', event.target.value)}
              />
            </Field>
            <Field label="DKS System Phone" help="dksPhone">
              <TextField
                size="small"
                value={form.dksPhone}
                autoComplete="off"
                helperText="Optional — only if this panel shares a DKS System ID with another gate"
                slotProps={{ htmlInput: { inputMode: 'tel', 'aria-label': 'DKS System Phone' } }}
                onChange={(event) => set('dksPhone', event.target.value)}
              />
            </Field>
          </>
        )}
        <Field label="Master code" help="gateMasterCode">
          <TextField
            size="small"
            type="password"
            value={form.masterCode}
            autoComplete="off"
            placeholder="saved (leave empty to keep)"
            slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 4, 'aria-label': 'Master code' } }}
            onChange={(event) => set('masterCode', event.target.value)}
          />
        </Field>
      </Box>
      {connType === 'serial_bridge' && liveRelays && (
        <Alert severity="info">
          Timed relay holds set while the bridge is online remain energized on the gate controller during a bridge outage until the bridge reconnects.
        </Alert>
      )}
      {connType === 'serial_bridge' && activeBridge && (
        <Stack spacing={1.5}>
          {(!activeBridge.online || !activeBridge.serialReady) && (
            <Alert severity="warning">
              {!activeBridge.online
                ? 'Bridge is offline. Pulls, sends, and live relays will fail until the bridge reconnects.'
                : 'Bridge is online, but the RS-232/LoRa USB link is not ready. Check the USB-to-LoRa stick connection.'}
            </Alert>
          )}
          {activeBridge.radio === 'unknown' && (
            <Alert severity="warning">
              The bridge's LoRa radio stick may be in AT command mode (radio state unknown). Board communication will fail until the radio is recovered.
            </Alert>
          )}
          {serialBaudWarning && (
            <Alert severity="warning">{serialBaudWarning}</Alert>
          )}
          <Paper elevation={0} sx={{ p: 2, borderRadius: 2, bgcolor: 'var(--md-stack-1)' }}>
            <Stack spacing={1.5}>
              <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                  {activeBridge.name}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {activeBridge.displayId}
                </Typography>
                <Chip
                  size="small"
                  label={activeBridge.online ? 'Online' : 'Offline'}
                  color={activeBridge.online ? 'success' : 'default'}
                  variant={activeBridge.online ? 'filled' : 'outlined'}
                />
                {activeBridge.state === 'revoked' && (
                  <Chip size="small" label="Revoked" color="error" />
                )}
                <Chip size="small" label={formatBoardVariant(activeBridge.boardVariant)} variant="outlined" />
                <Chip size="small" label={formatKeySource(activeBridge.keySource)} variant="outlined" />
              </Stack>
              <Stack direction="row" spacing={2} useFlexGap sx={{ flexWrap: 'wrap' }}>
                <Typography variant="body2" color="text.secondary">
                  Firmware: <strong>{activeBridge.firmware ?? '—'}</strong>
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Serial baud: <strong>{activeBridge.serialBaud != null ? `${activeBridge.serialBaud} baud` : '—'}</strong>
                </Typography>
                {showWifiRssi && (
                  <Typography variant="body2" color="text.secondary">
                    Wi-Fi RSSI: <strong>{activeBridge.wifiRssi} dBm</strong>
                  </Typography>
                )}
              </Stack>
              <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                {canIdentifyLed && (
                  <Button
                    size="small"
                    variant="outlined"
                    disabled={!activeBridge.online || activeBridge.state === 'revoked' || bridgeBusy}
                    onClick={identifyBridge}
                  >
                    Identify
                  </Button>
                )}
                <Button
                  size="small"
                  variant="outlined"
                  color="error"
                  disabled={activeBridge.state === 'revoked' || bridgeBusy}
                  onClick={revokeBridge}
                >
                  Revoke
                </Button>
              </Stack>
            </Stack>
          </Paper>
        </Stack>
      )}
      {changingMasterOnLocalSerial && !webSerialSupported && (
        <Alert severity="info">
          Changing the master code on a Local RS-232 gate requires verifying over Web Serial. {LOCAL_SERIAL_UNSUPPORTED_NOTE}
        </Alert>
      )}
      <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Button
          variant="contained"
          disabled={busy || (changingMasterOnLocalSerial && !webSerialSupported)}
          onClick={save}
        >
          {changingMasterOnLocalSerial ? 'Verify via Web Serial & Save' : direct || client ? 'Save gate connection' : 'Save gate login'}
        </Button>
        {client && busy && (
          <Button variant="outlined" color="error" onClick={() => abortRef.current?.abort()}>
            Cancel
          </Button>
        )}
        {info && <Typography variant="body2" color="text.secondary">{info}</Typography>}
      </Stack>
      {client && (busy || serialProgress !== null) && (
        <LinearProgress
          variant={serialProgress !== null ? 'determinate' : 'indeterminate'}
          value={serialProgress ?? 0}
          color={serialProgress === 100 ? 'success' : 'primary'}
          sx={{ borderRadius: 1 }}
        />
      )}
      {client && serialLog.length > 0 && (
        <pre className="job-log">{serialLog.join('\n')}</pre>
      )}
      {error && <Alert severity="error">{error}</Alert>}
      {confirmDialog}
    </Stack>
  );
}
