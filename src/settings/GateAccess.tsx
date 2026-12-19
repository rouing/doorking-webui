/**
 * @module web/ui/settings/GateAccess
 *
 * Who can reach the gate (admins): its connection (DKS login or direct link) and master code, gate users and API keys.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  LinearProgress,
  Link,
  Paper,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import type { ApiKeyInfo, BridgeDeviceInfo, ConnType, GateLogin, GateRole, GateSsoProvider, GateUser, SsoMode, TransportsInfo } from '../types.ts';
import { ApiError, errorText, useIsAdmin, type GateApi } from '../api.ts';
import { useBackLayer } from '../back.ts';
import { fmtDate, fmtIntlPhone, fmtTime, roleColor, roleLabel } from '../format.ts';
import {
  CONN_TYPE_HELP, CONN_TYPE_LABELS, connTypeOptions, DEFAULT_CONN_TYPE, defaultNetPortFor, DEFAULT_SERIAL_BAUD, EMPTY_GATE_LINK_FORM, formatBoardVariant,
  formatKeySource, gateLoginPayload, isClientConnType, isDirectConnType, liveRelaysSupported, LOCAL_SERIAL_UNSUPPORTED_NOTE, SERIAL_BAUDS,
} from '../lib/shared.ts';
import { loadWebSerialPrefs, runWebSerialLoginVerify, saveWebSerialPrefs } from '../serial/local-sync.ts';
import { isWebSerialSupported, requestSerialPort, type SerialBaudRate, type SerialFlowControl } from '../serial/web-serial-stream.ts';
import { buildUserSsoPatch, ssoModeBadgeLabel } from '../lib/sso.ts';
import { Choice, Field } from '../panes/fields.tsx';
import { useConfirm } from '../Confirm.tsx';
import { HelpTip } from '../HelpTip.tsx';

function mfaCounts(user: GateUser) {
  const passkeys = user.passkeyCount || 0;
  const biometric = user.biometricKeyCount || 0;
  const total = passkeys + biometric;
  const parts: string[] = [];
  if (passkeys > 0) parts.push(`${passkeys} passkey${passkeys === 1 ? '' : 's'}`);
  if (biometric > 0) parts.push(`${biometric} biometric key${biometric === 1 ? '' : 's'}`);
  return {
    passkeys,
    biometric,
    total,
    summary: `${passkeys} passkey${passkeys === 1 ? '' : 's'}, ${biometric} biometric key${biometric === 1 ? '' : 's'}`,
    detail: parts.join(', ') || 'None',
  };
}

function userEmailDisplay(user: GateUser): string {
  if (user.email && user.pendingEmail && user.pendingEmail !== user.email) {
    return `${user.email} (pending: ${user.pendingEmail})`;
  }
  if (user.email) return user.email;
  if (user.pendingEmail) return `${user.pendingEmail} (unconfirmed)`;
  return '';
}

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

interface RoleSelectProps {
  value: GateRole;
  onChange: (role: GateRole) => void;
  ariaLabel?: string;
  disabled?: boolean;
}

function RoleSelect({ value, onChange, ariaLabel, disabled }: RoleSelectProps) {
  return (
    <Choice
      value={value}
      ariaLabel={ariaLabel}
      disabled={disabled}
      onChange={(next) => onChange(next as GateRole)}
      options={[['readonly', 'Read only'], ['editor', 'Editor'], ['admin', 'Admin']]}
    />
  );
}

const USERS_PAGE = 10;

const SSO_MODE_OPTIONS: readonly (readonly [SsoMode, string])[] = [
  ['off', 'Off'],
  ['optional', 'Optional'],
  ['required', 'Required'],
];

interface EditGateUserDialogProps {
  user: GateUser | null;
  me: string;
  emailEnabled: boolean;
  ssoProviders: GateSsoProvider[];
  gapi: GateApi;
  onClose: () => void;
  onUsersUpdated: (users: GateUser[]) => void;
  onRemoved: (user: GateUser, reply: { users: GateUser[]; portalDeactivated?: boolean; userDeleted?: boolean }) => void;
  onReload?: () => Promise<void> | void;
  onSessionChange: () => void;
}

/**
 * Admin-only Edit User dialog for staff and resident portal users. Supports editing role (or upgrading a resident
 * to staff), email, phone, and staff SSO assignment, plus security actions (force password reset, delete MFA,
 * resend invite) and removing gate/portal access. Username is read-only.
 */
function EditGateUserDialog({
  user, me, emailEnabled, ssoProviders, gapi, onClose, onUsersUpdated, onRemoved, onReload, onSessionChange,
}: EditGateUserDialogProps) {
  const [role, setRole] = useState<GateRole>('readonly');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [ssoMode, setSsoMode] = useState<SsoMode>('off');
  const [ssoProviderId, setSsoProviderId] = useState('');
  const [tempPassword, setTempPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [warning, setWarning] = useState('');
  const [error, setError] = useState('');
  const [dialog, confirm] = useConfirm();

  const username = user?.username ?? '';
  const userRole = user?.role ?? 'readonly';
  const userEmail = user?.email ?? '';
  const userPendingEmail = user?.pendingEmail ?? '';
  const userPhone = user?.phone ?? '';
  const userSsoMode: SsoMode = userRole === 'resident' ? 'off' : (user?.ssoMode ?? 'off');
  const userSsoProviderId = userRole === 'resident' ? '' : (user?.ssoProviderId ?? '');

  useEffect(() => {
    setTempPassword('');
    setFeedback('');
    setWarning('');
    setError('');
  }, [username]);

  useEffect(() => {
    if (!username) return;
    setRole(userRole);
    setEmail(userPendingEmail || userEmail);
    setPhone(fmtIntlPhone(userPhone));
    setSsoMode(userSsoMode);
    setSsoProviderId(userSsoProviderId);
  }, [username, userRole, userEmail, userPendingEmail, userPhone, userSsoMode, userSsoProviderId]);

  useBackLayer(user !== null, () => { if (!busy) onClose(); });

  const initialEmail = (userPendingEmail || userEmail).trim();
  const initialPhone = fmtIntlPhone(userPhone).trim();
  const trimmedEmail = email.trim();
  const trimmedPhone = phone.trim();

  const hasPortalUnits = Boolean(user?.portalUnits && user.portalUnits.length > 0);
  const enabledSsoProviders = ssoProviders.filter((p) => p.enabled);
  const showSsoControls = ssoProviders.length > 0 && role !== 'resident';
  const ssoProviderOptions: (readonly [string, string])[] = enabledSsoProviders.map((p) => [p.id, p.name] as const);
  if (ssoProviderId && !ssoProviderOptions.some(([id]) => id === ssoProviderId)) {
    const matched = ssoProviders.find((p) => p.id === ssoProviderId);
    if (matched) ssoProviderOptions.push([matched.id, `${matched.name} (disabled)`]);
  }
  const emailInvalid = trimmedEmail !== '' && !SIMPLE_EMAIL_RE.test(trimmedEmail);
  const ssoInvalid = showSsoControls && ssoMode !== 'off' && !ssoProviderId;
  const patchBody: {
    role?: GateRole;
    email?: string;
    phone?: string;
    ssoMode?: SsoMode;
    ssoProviderId?: string | null;
  } = {};
  if (user) {
    if (role !== user.role && (role !== 'resident' || hasPortalUnits)) patchBody.role = role;
    if (trimmedEmail !== initialEmail) patchBody.email = trimmedEmail;
    if (trimmedPhone !== initialPhone) patchBody.phone = trimmedPhone;
    const ssoPatch = buildUserSsoPatch(user, role, ssoMode, ssoProviderId, ssoProviders.length > 0);
    if (ssoPatch.ssoMode !== undefined) patchBody.ssoMode = ssoPatch.ssoMode;
    if (ssoPatch.ssoProviderId !== undefined) patchBody.ssoProviderId = ssoPatch.ssoProviderId;
  }
  const hasChanges = Object.keys(patchBody).length > 0;

  const triggerReload = async () => {
    try { await Promise.resolve(onReload?.()); }
    catch { /* ignore secondary reload errors after a successful mutation */ }
  };

  const saveChanges = async () => {
    if (!user || busy || !hasChanges) return;
    if (emailInvalid) {
      setError('Enter a valid email address.');
      return;
    }
    if (ssoInvalid) {
      setError('Select an enabled SSO provider.');
      return;
    }
    setBusy(true);
    setError('');
    setFeedback('');
    setWarning('');
    try {
      const reply = await gapi<{ users: GateUser[]; warning?: string }>(
        'PUT',
        `/users/${encodeURIComponent(user.username)}`,
        patchBody,
      );
      onUsersUpdated(reply.users);
      if (user.username === me) onSessionChange();
      await triggerReload();
      setFeedback('Changes saved.');
      if (reply.warning) setWarning(reply.warning);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const forcePasswordReset = async () => {
    if (!user || busy) return;
    const password = tempPassword.trim();
    const ok = await confirm({
      title: `Force password reset for ${user.username}?`,
      action: 'Force password reset',
      color: 'red',
      body: password
        ? 'This sets the temporary password, signs out active sessions, and requires them to choose a new password at their next sign-in.'
        : `This signs out active sessions and requires a password reset at their next sign-in${emailEnabled ? ' (and emails a reset link if an email address is configured)' : ''}.`,
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    setFeedback('');
    setWarning('');
    try {
      const reply = await gapi<{ users: GateUser[]; resetEmailSent: boolean; sessionsRevoked: number; warning?: string }>(
        'POST',
        `/users/${encodeURIComponent(user.username)}/force-password-reset`,
        password ? { password } : {},
      );
      onUsersUpdated(reply.users);
      setTempPassword('');
      if (user.username === me) onSessionChange();
      const parts = [
        password
          ? 'Temporary password set; password reset required on next sign-in.'
          : 'Password reset required on next sign-in.',
      ];
      if (reply.resetEmailSent) parts.push('Reset link emailed.');
      if (reply.sessionsRevoked > 0) {
        parts.push(`${reply.sessionsRevoked} active session${reply.sessionsRevoked === 1 ? '' : 's'} revoked.`);
      }
      setFeedback(parts.join(' '));
      if (reply.warning) setWarning(reply.warning);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const deleteMfa = async () => {
    if (!user || busy) return;
    const mfa = mfaCounts(user);
    if (mfa.total === 0) return;
    const ok = await confirm({
      title: `Delete all MFA keys for ${user.username}?`,
      action: 'Delete MFA',
      color: 'red',
      body: `This permanently removes ${mfa.detail} from ${user.username}'s account. They will need to enroll passkeys or biometric keys again.`,
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    setFeedback('');
    setWarning('');
    try {
      const reply = await gapi<{ users: GateUser[]; passkeysRemoved: number; biometricKeysRemoved: number }>(
        'DELETE',
        `/users/${encodeURIComponent(user.username)}/mfa`,
      );
      onUsersUpdated(reply.users);
      if (user.username === me) onSessionChange();
      setFeedback(
        `Removed ${reply.passkeysRemoved} passkey${reply.passkeysRemoved === 1 ? '' : 's'} and `
        + `${reply.biometricKeysRemoved} biometric key${reply.biometricKeysRemoved === 1 ? '' : 's'}.`,
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const resendInvite = async () => {
    if (!user || busy) return;
    setBusy(true);
    setError('');
    setFeedback('');
    setWarning('');
    try {
      const reply = await gapi<{ users: GateUser[] }>(
        'POST',
        `/users/${encodeURIComponent(user.username)}/invite`,
        {},
      );
      onUsersUpdated(reply.users);
      setFeedback(`Invitation sent again to ${user.pendingEmail || user.email || user.username}.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const removeUser = async () => {
    if (!user || busy || user.username === me) return;
    const isPortalUser = user.role === 'resident' || Boolean(user.portalUnits && user.portalUnits.length > 0);
    const ok = await confirm({
      title: isPortalUser ? `Remove portal user ${user.username}?` : `Remove ${user.username} from this gate?`,
      action: isPortalUser ? 'Remove portal user' : 'Remove user',
      color: 'red',
      body: isPortalUser
        ? 'This disables resident portal access for their unit(s) and removes the portal user account. The resident directory entry will not be deleted.'
        : 'They will no longer see this gate. Their account stays (it may have other gates).',
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    setFeedback('');
    setWarning('');
    try {
      const reply = await gapi<{ users: GateUser[]; portalDeactivated?: boolean; userDeleted?: boolean }>(
        'DELETE',
        `/users/${encodeURIComponent(user.username)}`,
      );
      onRemoved(user, reply);
      await triggerReload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const mfa = user ? mfaCounts(user) : null;
  const isPortalUser = Boolean(user && (user.role === 'resident' || hasPortalUnits));
  const roleOptions: readonly [string, string][] = (user?.role === 'resident' || hasPortalUnits)
    ? [['resident', 'Resident (Portal)'], ['readonly', 'Read only'], ['editor', 'Editor'], ['admin', 'Admin']]
    : [['readonly', 'Read only'], ['editor', 'Editor'], ['admin', 'Admin']];

  return (
    <>
      {dialog}
      <Dialog
        open={user !== null}
        onClose={() => { if (!busy) onClose(); }}
        maxWidth="sm"
        fullWidth
      >
        {user && mfa && (
          <>
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, pb: 1 }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0, flexWrap: 'wrap' }}>
                <Typography variant="h6" component="span" sx={{ fontWeight: 600 }}>
                  {user.username}
                </Typography>
                {user.username === me && <Chip size="small" label="you" />}
              </Stack>
              <IconButton size="small" aria-label="Close" disabled={busy} onClick={onClose}>
                <CloseIcon fontSize="small" />
              </IconButton>
            </DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2.5}>
                <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <Chip
                    size="small"
                    color={roleColor(user.role)}
                    label={user.role === 'resident' ? 'Resident (Portal)' : roleLabel(user.role)}
                  />
                  {user.invited && <Chip size="small" label="Invited" color="warning" />}
                  {user.ssoProviders && user.ssoProviders.length > 0 && (
                    <Tooltip title={`Linked SSO: ${user.ssoProviders.join(', ')}`}>
                      <Chip size="small" label="SSO" color="primary" />
                    </Tooltip>
                  )}
                  {ssoProviders.length > 0 && user.role !== 'resident' && ssoModeBadgeLabel(user.ssoMode) && (
                    <Chip
                      size="small"
                      color="primary"
                      variant={user.ssoMode === 'required' ? 'filled' : 'outlined'}
                      label={ssoModeBadgeLabel(user.ssoMode)}
                    />
                  )}
                  <Chip
                    size="small"
                    color={mfa.total > 0 ? 'info' : 'default'}
                    label={`MFA: ${mfa.summary}`}
                  />
                  <Tooltip title={user.lastSignIn ? fmtTime(user.lastSignIn) : 'Has never signed in'}>
                    <Chip
                      size="small"
                      label={`Last sign-in: ${user.lastSignIn ? fmtDate(user.lastSignIn) : 'Never'}`}
                    />
                  </Tooltip>
                  {user.portalUnits && user.portalUnits.length > 0 && (
                    <Chip
                      size="small"
                      color="success"
                      variant="outlined"
                      label={`Portal units: ${user.portalUnits.join(', ')}`}
                    />
                  )}
                </Stack>

                <Stack spacing={1.5}>
                  <Field label="Role">
                    <Choice
                      value={role}
                      ariaLabel={`Role for ${user.username}`}
                      disabled={busy}
                      onChange={(next) => {
                        const nextRole = next as GateRole;
                        setRole(nextRole);
                        if (nextRole === 'resident') {
                          setSsoMode('off');
                          setSsoProviderId('');
                        }
                      }}
                      options={roleOptions}
                    />
                    {hasPortalUnits && (
                      <Typography variant="caption" color="text.secondary">
                        Changing this user&apos;s role preserves their Resident Portal login and unit binding.
                      </Typography>
                    )}
                    {!hasPortalUnits && user.role === 'resident' && role !== 'resident' && (
                      <Typography variant="caption" color="text.secondary">
                        Upgrading grants staff access to this gate.
                      </Typography>
                    )}
                  </Field>

                  <Field label="Email">
                    <TextField
                      size="small"
                      type="email"
                      fullWidth
                      value={email}
                      disabled={busy}
                      error={emailInvalid}
                      helperText={
                        emailInvalid
                          ? 'Enter a valid email address.'
                          : user.email && user.pendingEmail && user.pendingEmail !== user.email
                            ? `Confirmed: ${user.email} · Pending: ${user.pendingEmail}`
                            : !user.email && user.pendingEmail
                              ? 'Unconfirmed email address'
                              : undefined
                      }
                      placeholder="name@example.com"
                      slotProps={{ htmlInput: { 'aria-label': 'Email address' } }}
                      onChange={(event) => setEmail(event.target.value)}
                    />
                  </Field>

                  <Field label="Phone number">
                    <TextField
                      size="small"
                      type="tel"
                      fullWidth
                      value={phone}
                      disabled={busy}
                      placeholder="(214) 555-0100 or +44 20 7946 0958"
                      slotProps={{ htmlInput: { inputMode: 'tel', 'aria-label': 'Phone number' } }}
                      onChange={(event) => setPhone(event.target.value)}
                    />
                  </Field>

                  {showSsoControls && (
                    <>
                      <Field label="Single Sign-On">
                        <Choice
                          value={ssoMode}
                          ariaLabel={`Single Sign-On mode for ${user.username}`}
                          disabled={busy}
                          options={SSO_MODE_OPTIONS}
                          onChange={(next) => {
                            const nextMode = next as SsoMode;
                            setSsoMode(nextMode);
                            if (nextMode === 'off') {
                              setSsoProviderId('');
                            } else if (!ssoProviderId && enabledSsoProviders.length > 0) {
                              setSsoProviderId(enabledSsoProviders[0].id);
                            }
                          }}
                        />
                        {ssoMode === 'required' && (
                          <Typography variant="caption" color="text.secondary">
                            Password sign-in will be disabled for this account on this gate (SSO or passkey required).
                          </Typography>
                        )}
                      </Field>

                      {ssoMode !== 'off' && (
                        <Field label="SSO provider">
                          {ssoProviderOptions.length > 0 ? (
                            <Choice
                              value={ssoProviderId}
                              ariaLabel={`SSO provider for ${user.username}`}
                              disabled={busy}
                              options={ssoProviderId ? ssoProviderOptions : [['', 'Select a provider…'], ...ssoProviderOptions]}
                              onChange={(next) => setSsoProviderId(next)}
                            />
                          ) : (
                            <Typography variant="caption" color="error">
                              Enable a gate SSO provider in Single Sign-On settings first.
                            </Typography>
                          )}
                        </Field>
                      )}
                    </>
                  )}

                  <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                    <Button
                      variant="contained"
                      disabled={busy || !hasChanges || emailInvalid || ssoInvalid}
                      onClick={saveChanges}
                    >
                      Save changes
                    </Button>
                  </Stack>
                </Stack>

                {feedback && <Alert severity="success">{feedback}</Alert>}
                {warning && <Alert severity="warning">{warning}</Alert>}
                {error && <Alert severity="error">{error}</Alert>}

                <Divider />

                <Paper elevation={0} sx={{ p: 2, borderRadius: 2, bgcolor: 'var(--md-surface-low)' }}>
                  <Stack spacing={1.5}>
                    <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>Account security</Typography>
                    <Field label="Temporary password (optional)">
                      <TextField
                        size="small"
                        type="password"
                        fullWidth
                        autoComplete="new-password"
                        placeholder="Leave blank to require reset on next sign-in"
                        value={tempPassword}
                        disabled={busy}
                        slotProps={{ htmlInput: { 'aria-label': 'Temporary password' } }}
                        onChange={(event) => setTempPassword(event.target.value)}
                      />
                    </Field>
                    <Typography variant="caption" color="text.secondary">
                      Leave blank to require a reset on next sign-in{emailEnabled ? ' and email a reset link if an email address is configured' : ''}.
                    </Typography>
                    <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                      <Button
                        size="small"
                        variant="outlined"
                        color="warning"
                        disabled={busy}
                        onClick={forcePasswordReset}
                      >
                        Force password reset
                      </Button>
                      <Button
                        size="small"
                        variant="outlined"
                        color="error"
                        disabled={busy || mfa.total === 0}
                        onClick={deleteMfa}
                      >
                        {mfa.total === 0
                          ? 'Delete MFA (0 keys)'
                          : `Delete MFA (${mfa.passkeys} passkey${mfa.passkeys === 1 ? '' : 's'}, ${mfa.biometric} biometric)`}
                      </Button>
                      {user.invited && emailEnabled && (
                        <Button
                          size="small"
                          variant="outlined"
                          disabled={busy}
                          onClick={resendInvite}
                        >
                          Resend invite email
                        </Button>
                      )}
                    </Stack>
                  </Stack>
                </Paper>

                {user.username !== me && (
                  <Paper
                    elevation={0}
                    sx={(theme) => ({
                      p: 2,
                      borderRadius: 2,
                      bgcolor: alpha(theme.palette.error.main, 0.08),
                    })}
                  >
                    <Stack spacing={1}>
                      <Typography variant="subtitle2" color="error" sx={{ fontWeight: 600 }}>
                        {isPortalUser ? 'Remove portal user' : 'Remove user'}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {isPortalUser
                          ? 'Disables resident portal access for their unit(s) and removes the portal user account. The resident directory entry is kept.'
                          : 'Removes this user\'s access to this gate. Their account stays if they have access to other gates.'}
                      </Typography>
                      <Box>
                        <Button
                          size="small"
                          variant="contained"
                          color="error"
                          disabled={busy}
                          onClick={removeUser}
                        >
                          {isPortalUser ? 'Remove portal user' : 'Remove user'}
                        </Button>
                      </Box>
                    </Stack>
                  </Paper>
                )}
              </Stack>
            </DialogContent>
            <DialogActions sx={{ px: 3, py: 1.5 }}>
              <Button color="inherit" disabled={busy} onClick={onClose}>Close</Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </>
  );
}

interface GateUsersCardProps {
  gapi: GateApi;
  me: string;
  emailEnabled: boolean;
  ssoProviders?: GateSsoProvider[];
  refreshKey?: number;
  onReload?: () => Promise<void> | void;
  onSessionChange: () => void;
}

/**
 * Collapsible, compact list of who may use this gate (admins, editors, read-only staff, and residents), rendered as
 * paged bubble cards matching the Login Audit Log style.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function GateUsersCard({ gapi, me, emailEnabled, ssoProviders = [], refreshKey = 0, onReload, onSessionChange }: GateUsersCardProps) {
  const isAdmin = useIsAdmin();
  const [expanded, setExpanded] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [users, setUsers] = useState<GateUser[]>([]);
  const [filter, setFilter] = useState<'all' | 'staff' | 'resident'>('all');
  const [shown, setShown] = useState(USERS_PAGE);
  const [editingUsername, setEditingUsername] = useState<string | null>(null);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const reqId = useRef(0);
  const load = useCallback(async () => {
    const id = ++reqId.current;
    try {
      const reply = await gapi<{ users: GateUser[] }>('GET', '/users');
      if (reqId.current === id) {
        setUsers(reply.users);
        setLoaded(true);
        setError('');
      }
    } catch (err) {
      if (reqId.current === id) setError(errorText(err));
    }
  }, [gapi]);
  useEffect(() => {
    reqId.current++;
    setLoaded(false);
    setUsers([]);
    setEditingUsername(null);
  }, [gapi]);
  useEffect(() => {
    void load();
    return () => { reqId.current++; };
  }, [refreshKey, load]);
  useEffect(() => { setShown(USERS_PAGE); }, [filter]);

  const editingUser = editingUsername ? users.find((u) => u.username === editingUsername) || null : null;
  const staffCount = users.filter((u) => u.role !== 'resident').length;
  const residentCount = users.length - staffCount;
  const filtered = users.filter((u) => (filter === 'all' ? true : filter === 'resident' ? u.role === 'resident' : u.role !== 'resident'));
  const visible = filtered.slice(0, shown);

  return (
    <>
      {isAdmin && (
        <EditGateUserDialog
          user={editingUser}
          me={me}
          emailEnabled={emailEnabled}
          ssoProviders={ssoProviders}
          gapi={gapi}
          onClose={() => setEditingUsername(null)}
          onUsersUpdated={(nextUsers) => { setUsers(nextUsers); setLoaded(true); setError(''); }}
          onRemoved={(removedUser, reply) => {
            setUsers(reply.users);
            setLoaded(true);
            setEditingUsername(null);
            setError('');
            setInfo(
              reply.portalDeactivated
                ? `${removedUser.username} removed and resident portal access disabled.`
                : `${removedUser.username} removed.`,
            );
          }}
          onReload={onReload}
          onSessionChange={onSessionChange}
        />
      )}
      <Accordion
        variant="outlined"
        disableGutters
        expanded={expanded}
        onChange={(_, open) => setExpanded(open)}
        slotProps={{ transition: { unmountOnExit: true } }}
      >
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', pr: 1 }}>
          <Typography variant="h6" component="h2" sx={{ display: 'flex', alignItems: 'center' }}>
            Gate users<HelpTip of="gateRole" />
          </Typography>
          {loaded && <Chip size="small" label={`${staffCount} staff`} color="primary" />}
          {loaded && residentCount > 0 && <Chip size="small" label={`${residentCount} resident${residentCount === 1 ? '' : 's'}`} color="success" />}
        </Stack>
      </AccordionSummary>
      <AccordionDetails sx={{ pt: 0 }}>
        <Stack spacing={2}>
          <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Typography variant="body2" color="text.secondary">
              <strong>Admin</strong>: full access. <strong>Editor</strong>: edits working copy only. <strong>Read only</strong>: view, pull &amp; cameras.
            </Typography>
            <ToggleButtonGroup
              size="small"
              exclusive
              value={filter}
              aria-label="Filter gate users"
              onChange={(_, next) => { if (next) setFilter(next); }}
            >
              <ToggleButton value="all">All ({users.length})</ToggleButton>
              <ToggleButton value="staff">Staff ({staffCount})</ToggleButton>
              <ToggleButton value="resident">Residents ({residentCount})</ToggleButton>
            </ToggleButtonGroup>
          </Stack>
          {loaded && !filtered.length ? (
            <Typography variant="body2" color="text.secondary">No gate users in this view.</Typography>
          ) : (
            <Stack spacing={1}>
              {visible.map((user) => {
                const mfa = mfaCounts(user);
                const emailText = userEmailDisplay(user);
                const ssoModeBadge = isAdmin && ssoProviders.length > 0 && user.role !== 'resident'
                  ? ssoModeBadgeLabel(user.ssoMode)
                  : null;
                const assignedProvider = user.ssoProviderId
                  ? ssoProviders.find((p) => p.id === user.ssoProviderId)
                  : undefined;
                return (
                  <Paper key={user.username} elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-1)' }}>
                    <Stack spacing={1}>
                      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                        <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', minWidth: 0 }}>
                          <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{user.username}</Typography>
                          {user.username === me && <Chip size="small" label="you" />}
                          <Chip size="small" color={roleColor(user.role)} label={roleLabel(user.role)} />
                          {user.ssoProviders && user.ssoProviders.length > 0 && (
                            <Tooltip title={`Linked SSO: ${user.ssoProviders.join(', ')}`}>
                              <Chip size="small" label="SSO" color="primary" />
                            </Tooltip>
                          )}
                          {ssoModeBadge && (
                            <Tooltip title={assignedProvider ? `${ssoModeBadge} (${assignedProvider.name})` : ssoModeBadge}>
                              <Chip
                                size="small"
                                color="primary"
                                variant={user.ssoMode === 'required' ? 'filled' : 'outlined'}
                                label={ssoModeBadge}
                              />
                            </Tooltip>
                          )}
                          {user.invited && <Chip size="small" label="Invited" color="warning" />}
                          {mfa.total > 0 && (
                            <Tooltip title={`MFA: ${mfa.summary}`}>
                              <Chip size="small" color="info" label={`MFA (${mfa.total})`} />
                            </Tooltip>
                          )}
                          {user.portalUnits && user.portalUnits.map((unit) => (
                            <Chip key={unit} size="small" variant="outlined" color="success" label={`Unit ${unit}`} />
                          ))}
                        </Stack>
                        {isAdmin && user.username !== me && (
                          <Tooltip title={`Edit ${user.username}`}>
                            <IconButton
                              size="small"
                              aria-label={`Edit ${user.username}`}
                              sx={{ flexShrink: 0 }}
                              onClick={() => setEditingUsername(user.username)}
                            >
                              <EditOutlinedIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </Stack>
                      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                        {emailText && (
                          <Typography variant="caption" color="text.secondary">{emailText}</Typography>
                        )}
                        {user.phone && (
                          <Link href={`tel:${user.phone}`} variant="caption">{fmtIntlPhone(user.phone)}</Link>
                        )}
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          title={user.lastSignIn ? fmtTime(user.lastSignIn) : undefined}
                        >
                          Last sign-in: {user.lastSignIn ? fmtDate(user.lastSignIn) : 'Never'}
                        </Typography>
                        {user.grantedBy && (
                          <Typography variant="caption" color="text.secondary">
                            Added by {user.grantedBy}
                          </Typography>
                        )}
                      </Stack>
                    </Stack>
                  </Paper>
                );
              })}
            </Stack>
          )}
          {filtered.length > shown && (
            <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
              <Button size="small" variant="outlined" onClick={() => setShown((n) => n + USERS_PAGE)}>
                Show {Math.min(USERS_PAGE, filtered.length - shown)} more
              </Button>
              <Typography variant="caption" color="text.secondary">
                Showing {shown} of {filtered.length}
              </Typography>
            </Stack>
          )}
          {info && <Typography variant="body2" color="text.secondary">{info}</Typography>}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </AccordionDetails>
    </Accordion>
    </>
  );
}

interface AddGateUserCardProps {
  gapi: GateApi;
  emailEnabled: boolean;
  onChanged: () => void;
}

/**
 * Separate card for creating a new staff account for this gate or sharing the gate with an existing account
 * (including upgrading a resident account to staff via Share).
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function AddGateUserCard({ gapi, emailEnabled, onChanged }: AddGateUserCardProps) {
  const [create, setCreate] = useState({ username: '', password: '', email: '', role: 'readonly' as GateRole });
  const [createInfo, setCreateInfo] = useState('');
  const [createError, setCreateError] = useState('');
  const [exists, setExists] = useState('');
  const [share, setShare] = useState({ username: '', role: 'readonly' as GateRole });
  const [shareInfo, setShareInfo] = useState('');
  const [shareError, setShareError] = useState('');
  const [busy, setBusy] = useState(false);

  const shareWith = async (username: string, role: GateRole, setOk: (text: string) => void, setErr: (text: string) => void) => {
    if (busy) return false;
    setBusy(true);
    setErr('');
    try {
      await gapi('POST', '/share', { username, role });
      setOk(`Shared with ${username.trim().toLowerCase()}.`);
      onChanged();
      return true;
    } catch (err) {
      setOk('');
      setErr(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const createUser = async () => {
    if (busy) return;
    setBusy(true);
    setExists('');
    setCreateError('');
    try {
      const reply = await gapi<{ users: GateUser[]; invited: boolean }>('POST', '/users', create);
      const who = create.username.trim().toLowerCase();
      setCreateInfo(reply.invited ? `Invitation sent to ${create.email.trim()}. ${who} chooses their password with the link (valid 72 hours).`
        : `Account ${who} created. Give them the username and temporary password; they choose their own at their first sign-in.`);
      setCreate({ username: '', password: '', email: '', role: 'readonly' });
      onChanged();
    } catch (err) {
      setCreateInfo('');
      setCreateError(errorText(err));
      if (err instanceof ApiError && err.body.exists) setExists(create.username.trim().toLowerCase());
      if (err instanceof ApiError && Array.isArray(err.body.users)) onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack spacing={2.5}>
      <Stack spacing={1.5}>
        <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600 }}>Create an account for this gate</Typography>
            <Typography variant="body2" color="text.secondary">
              {emailEnabled ? 'With an email and no password, they get an invitation link to choose their own password. Without an email, set a temporary password; they choose their own at their first sign-in.'
                : 'Set a temporary password; they choose their own at their first sign-in. (Email invitations need email set up on the server.)'}
            </Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' }, gap: 2 }}>
              <Field label="Username">
                <TextField
                  size="small"
                  value={create.username}
                  autoComplete="off"
                  slotProps={{ htmlInput: { 'aria-label': 'New account username' } }}
                  onChange={(event) => setCreate({ ...create, username: event.target.value })}
                />
              </Field>
              <Field label={emailEnabled ? 'Temporary password (only without an invitation)' : 'Temporary password (12+ characters)'}>
                <TextField
                  size="small"
                  type="password"
                  value={create.password}
                  autoComplete="new-password"
                  slotProps={{ htmlInput: { 'aria-label': 'Temporary password' } }}
                  onChange={(event) => setCreate({ ...create, password: event.target.value })}
                />
              </Field>
              <Field label={emailEnabled ? 'Email (sends an invitation)' : 'Email (optional)'}>
                <TextField
                  size="small"
                  type="email"
                  value={create.email}
                  slotProps={{ htmlInput: { 'aria-label': 'New account email' } }}
                  onChange={(event) => setCreate({ ...create, email: event.target.value })}
                />
              </Field>
              <Field label="Role">
                <RoleSelect value={create.role} ariaLabel="New account role" onChange={(role) => setCreate({ ...create, role })} />
              </Field>
            </Box>
            <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Button variant="contained" disabled={busy} onClick={createUser}>Create account</Button>
              {exists && (
                <Button variant="outlined" disabled={busy} onClick={async () => { if (await shareWith(exists, create.role, setCreateInfo, setCreateError)) setExists(''); }}>
                  Share this gate with {exists} instead
                </Button>
              )}
              {createInfo && <Typography variant="body2" color="text.secondary">{createInfo}</Typography>}
            </Stack>
            {createError && <Alert severity="error">{createError}</Alert>}
          </Stack>

          <Stack spacing={1.5}>
            <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600 }}>Share with an existing account</Typography>
            <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <Field label="Username or email">
                <TextField
                  size="small"
                  value={share.username}
                  placeholder="Username or email"
                  autoComplete="off"
                  slotProps={{ htmlInput: { 'aria-label': 'Username or email' } }}
                  onChange={(event) => setShare({ ...share, username: event.target.value })}
                />
              </Field>
              <Field label="Role">
                <RoleSelect value={share.role} ariaLabel="Shared account role" onChange={(role) => setShare({ ...share, role })} />
              </Field>
              <Button variant="contained" disabled={busy} onClick={async () => { if (await shareWith(share.username, share.role, setShareInfo, setShareError)) setShare({ username: '', role: 'readonly' }); }}>
                Share
              </Button>
              {shareInfo && <Typography variant="body2" color="text.secondary">{shareInfo}</Typography>}
            </Stack>
            {shareError && <Alert severity="error">{shareError}</Alert>}
          </Stack>
        </Stack>
  );
}

interface ApiKeysCardProps {
  phone: string;
  gapi: GateApi;
}

/**
 * API keys for scripts and other systems (admins). A key belongs to this gate, not to a person; it is shown once when
 * created and works only on this gate's routes, with its own role. Revoking stops it at once.
 *
 * @param props - Component props.
 * @param props.phone - Gate system phone number (digits or formatted).
 * @param props.gapi - Gate-scoped API fetch helper.
 * @returns Rendered React element.
 */
const SCOPE_PRESETS: Record<string, { label: string; scopes: string[] | null; minRole?: GateRole }> = {
  full: { label: 'Full role access', scopes: null },
  mcpRead: {
    label: 'MCP Read-Only',
    scopes: ['gate:read', 'directory:read', 'transactions:read', 'insights:read', 'history:read', 'settings:read', 'relays:read', 'schedules:read', 'cameras:read'],
  },
  mcpStaging: {
    label: 'MCP Working-Copy Staging (no Send/Relays)',
    scopes: ['gate:read', 'directory:read', 'directory:write', 'transactions:read', 'insights:read', 'history:read', 'settings:read', 'settings:write', 'relays:read', 'schedules:read', 'cameras:read', 'gate:pull'],
    minRole: 'editor',
  },
};

export function ApiKeysCard({ phone, gapi }: ApiKeysCardProps) {
  const [keys, setKeys] = useState<ApiKeyInfo[]>([]);
  const [form, setForm] = useState({ name: '', role: 'readonly' as GateRole, expiresDays: '0', scopePreset: 'full' });
  const [created, setCreated] = useState<{ key: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [dialog, confirm] = useConfirm();
  const reqId = useRef(0);
  const load = useCallback(async () => {
    const id = ++reqId.current;
    try {
      const reply = await gapi<{ apiKeys: ApiKeyInfo[] }>('GET', '/api-keys');
      if (reqId.current === id) { setKeys(reply.apiKeys); setError(''); }
    } catch (err) {
      if (reqId.current === id) setError(errorText(err));
    }
  }, [gapi]);
  useEffect(() => {
    void load();
    return () => { reqId.current++; };
  }, [load]);
  const create = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const preset = SCOPE_PRESETS[form.scopePreset] || SCOPE_PRESETS.full;
      const body: Record<string, unknown> = { name: form.name, role: form.role, expiresDays: Number(form.expiresDays) };
      if (preset.scopes) body.scopes = preset.scopes;
      const reply = await gapi<{ key: string; apiKey: ApiKeyInfo }>('POST', '/api-keys', body);
      setCreated({ key: reply.key, name: reply.apiKey.name });
      setForm({ name: '', role: 'readonly', expiresDays: '0', scopePreset: 'full' });
      setInfo('');
      await load();
    } catch (err) {
      setInfo('');
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (apiKey: ApiKeyInfo) => {
    if (busy) return;
    if (!await confirm({ title: `Revoke the API key "${apiKey.name}"?`, action: 'Revoke', color: 'red',
      body: 'Anything using it stops working at once. This can\'t be undone; create a new key if needed.' })) return;
    setBusy(true);
    setError('');
    try {
      setKeys((await gapi<{ apiKeys: ApiKeyInfo[] }>('DELETE', `/api-keys/${encodeURIComponent(apiKey.id)}`)).apiKeys);
      setInfo(`Revoked "${apiKey.name}".`);
    } catch (err) {
      setInfo('');
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.key);
      setError('');
      setInfo('Copied.');
    } catch {
      setError('Copy failed: select the key and copy it.');
    }
  };
  return (
    <Card>
      {dialog}
      <CardContent>
        <Stack spacing={2}>
          <Typography variant="h6" component="h2" sx={{ display: 'flex', alignItems: 'center' }}>
            API keys<HelpTip of="apiKeys" />
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Keys let scripts and other systems use this gate&apos;s API without a username or password. A key belongs to the gate (it keeps working if
            the person who made it leaves) and works only on this gate. <strong>Read only</strong> keys can view and pull; <strong>Editor</strong> keys can edit
            the working copy; <strong>Admin</strong> keys can also send. No key can change the gate login, users, API keys, or delete the gate&apos;s data. Send it as the header{' '}
            <code>Authorization: Bearer &lt;key&gt;</code> to <code>/api/gates/{phone}/…</code>.{' '}
            <Link href="/api/docs" target="_blank" rel="noopener">API documentation ↗</Link> (try calls there with a key).
          </Typography>
          {created && (
            <Alert severity="success">
              <Stack spacing={1}>
                <Typography variant="body2">
                  Key &ldquo;{created.name}&rdquo; created. <strong>Copy it now: it won&apos;t be shown again.</strong>
                </Typography>
                <Box component="code" sx={{ display: 'block', wordBreak: 'break-all', userSelect: 'all', fontFamily: 'monospace' }}>
                  {created.key}
                </Box>
                <Stack direction="row" spacing={1}>
                  <Button size="small" variant="contained" onClick={copy}>Copy</Button>
                  <Button size="small" variant="outlined" color="inherit" onClick={() => setCreated(null)}>Done</Button>
                </Stack>
              </Stack>
            </Alert>
          )}
          {keys.length > 0 && (
            <Stack spacing={1}>
              {keys.map((apiKey) => {
                const expired = Boolean(apiKey.expiresAt && new Date(apiKey.expiresAt).getTime() <= Date.now());
                return (
                  <Paper key={apiKey.id} elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'var(--md-stack-1)' }}>
                    <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                      <Stack spacing={0.75} sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{apiKey.name}</Typography>
                        <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                          <Chip size="small" color={roleColor(apiKey.role)} label={roleLabel(apiKey.role)} />
                          {apiKey.scopes && apiKey.scopes.length > 0 && (
                            <Tooltip title={apiKey.scopes.join(', ')}>
                              <Chip size="small" color="info" label={`Scoped (${apiKey.scopes.length})`} />
                            </Tooltip>
                          )}
                          <Chip size="small" label={`Created ${fmtTime(apiKey.createdAt)} · ${apiKey.createdBy}`} />
                          {apiKey.expiresAt ? (
                            <Chip
                              size="small"
                              color={expired ? 'error' : 'default'}
                              label={`${expired ? 'Expired' : 'Expires'} ${fmtTime(apiKey.expiresAt)}`}
                            />
                          ) : (
                            <Chip size="small" label="No expiry" />
                          )}
                          <Chip size="small" label={apiKey.lastUsedAt ? `Used ${fmtTime(apiKey.lastUsedAt)}` : 'Unused'} />
                        </Stack>
                      </Stack>
                      <Button size="small" variant="contained" color="error" disabled={busy} sx={{ flexShrink: 0 }} onClick={() => revoke(apiKey)}>
                        Revoke
                      </Button>
                    </Stack>
                  </Paper>
                );
              })}
            </Stack>
          )}
          <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <Field label="Name">
              <TextField
                size="small"
                value={form.name}
                placeholder="e.g. Home Assistant"
                slotProps={{ htmlInput: { maxLength: 40, 'aria-label': 'API key name' } }}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </Field>
            <Field label="Role">
              <RoleSelect value={form.role} ariaLabel="API key role" onChange={(role) => setForm({ ...form, role })} />
            </Field>
            <Field label="Scopes">
              <Choice
                value={form.scopePreset}
                ariaLabel="API key scopes"
                onChange={(scopePreset) => {
                  const minRole = SCOPE_PRESETS[scopePreset]?.minRole;
                  const role = minRole && form.role === 'readonly' ? minRole : form.role;
                  setForm({ ...form, scopePreset, role });
                }}
                options={Object.entries(SCOPE_PRESETS).map(([k, v]) => [k, v.label] as [string, string])}
              />
            </Field>
            <Field label="Expires">
              <Choice
                value={form.expiresDays}
                ariaLabel="API key expiration"
                onChange={(value) => setForm({ ...form, expiresDays: value })}
                options={[['0', 'Never'], ['30', 'In 30 days'], ['90', 'In 90 days'], ['365', 'In 1 year']]}
              />
            </Field>
            <Button variant="contained" disabled={busy} onClick={create}>Create API key</Button>
            {info && <Typography variant="body2" color="text.secondary">{info}</Typography>}
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </CardContent>
    </Card>
  );
}
