import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import {
  Alert,
  AppBar,
  Box,
  Button,
  ButtonBase,
  Chip,
  Container,
  Divider,
  Drawer,
  Fab,
  IconButton,
  LinearProgress,
  Link,
  Paper,
  Stack,
  TextField,
  Toolbar,
  Typography,
  useTheme,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import Brightness6OutlinedIcon from '@mui/icons-material/Brightness6Outlined';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import FenceOutlinedIcon from '@mui/icons-material/FenceOutlined';
import LogoutOutlinedIcon from '@mui/icons-material/LogoutOutlined';
import MeetingRoomOutlinedIcon from '@mui/icons-material/MeetingRoomOutlined';
import PersonOutlinedIcon from '@mui/icons-material/PersonOutlined';
import type { ConnType, GateInfo, Job, SystemFamily } from './types.ts';
import { api, errorText, type SocialHashNotice } from './api.ts';
import { useBackLayer } from './back.ts';
import { startWebTrace } from './firebase.ts';
import { useConfirm } from './Confirm.tsx';
import { GateBrandHeader } from './components/GateBrandHeader.tsx';
import { resolveBrandAsset } from './lib/branding.ts';
import { roleColor, roleLabel } from './format.ts';
import { usePhone } from './phone.ts';
import { fmtPhone } from './lib/shared.ts';
import { HiddenStaffGatesBanner } from './account/SocialSignIn.tsx';
import { UserSettings } from './account/UserSettings.tsx';
import { Choice, Field } from './panes/fields.tsx';
import { ConfigFields } from './settings/GateConfig.tsx';
import {
  addGatePayload, CONN_TYPE_HELP, CONN_TYPE_LABELS, connTypeOptions, DEFAULT_CONN_TYPE, defaultNetPortFor, EMPTY_GATE_LINK_FORM, formatClaimCode, GATE_CONFIG_KEYS, isClientConnType,
  isDirectConnType, isSeries1812, LOCAL_SERIAL_UNSUPPORTED_NOTE, SERIAL_BAUDS, SERIES1812_GATE_CONFIG_KEYS,
} from './lib/shared.ts';
import { runWebSerialAddGate, saveWebSerialPrefs } from './serial/local-sync.ts';
import { isWebSerialSupported, requestSerialPort, type SerialBaudRate, type SerialFlowControl } from './serial/web-serial-stream.ts';
import type { SignedIn } from './App.tsx';

/**
 * Gate label.
 *
 * @param gate - Gate summary (`phoneNumber`, `siteName`, `role`).
 * @returns Computed result.
 */
export const gateLabel = (gate: GateInfo) => gate.siteName || `Gate ${gate.phoneNumber}`;

interface AddGateProps {
  session: SignedIn;
  onAdded: (openedPhoneNumber?: string) => void;
}

const EMPTY_ADD_FORM = { phoneNumber: '', masterCode: '', ...EMPTY_GATE_LINK_FORM };
const SYSTEM_FAMILY_OPTIONS = [
  ['series30', 'Series 30 (1833 / 1834 / 1835 / 1837 / 1838)'],
  ['series1812', 'Series 1812'],
] as const;

/**
 * Adds a gate: its family, phone, master code, connection (DKS login, a direct network/serial target the server enables, or
 * Local RS-232 via Web Serial) and gate configuration. The gate is added (with this user as its admin) only when the
 * initial residents pull succeeds.
 */
function AddGate({ session, onAdded }: AddGateProps) {
  const [form, setForm] = useState(EMPTY_ADD_FORM);
  const [systemFamily, setSystemFamily] = useState<SystemFamily>('series30');
  const [connType, setConnType] = useState<ConnType>(DEFAULT_CONN_TYPE);
  const [flowControl, setFlowControl] = useState<SerialFlowControl>('hardware');
  const [cfg, setCfg] = useState<Record<string, string>>(() => Object.fromEntries(GATE_CONFIG_KEYS.map((key) => [key, session.defaults[key] || ''])));
  const [job, setJob] = useState<Job | null>(null);
  const [serialLog, setSerialLog] = useState<string[]>([]);
  const [serialProgress, setSerialProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const serialAbortRef = useRef<AbortController | null>(null);
  const onAddedRef = useRef(onAdded);
  onAddedRef.current = onAdded;
  const set = (key: keyof typeof form, value: string) => setForm((prev) => ({ ...prev, [key]: value }));
  const resetForm = () => {
    setForm(EMPTY_ADD_FORM);
    setSystemFamily('series30');
    setConnType(DEFAULT_CONN_TYPE);
    setFlowControl('hardware');
    setCfg(Object.fromEntries(GATE_CONFIG_KEYS.map((key) => [key, session.defaults[key] || ''])));
  };

  const mounted = useRef(true);
  const checking = useRef(false); // a gate add was started or seen running: a failed check is tried again
  /**
   * Polls the checking pull every 3 s while it runs. Stops when the form closes (a check still on its way then
   * doesn't start polling again).
   */
  const poll = async () => {
    clearTimeout(timer.current);
    const reply = await api<{ job: Job | null }>('GET', '/api/gate-add').catch(() => undefined);
    if (!mounted.current) return;
    if (reply === undefined) {
      if (checking.current) timer.current = setTimeout(poll, 3000);
      else setBusy(false);
      return;
    }
    const latest = reply.job;
    setJob(latest);
    if (latest && latest.state === 'running') { checking.current = true; timer.current = setTimeout(poll, 3000); return; }
    checking.current = false;
    setBusy(false);
    if (latest && latest.state === 'done') {
      resetForm();
      onAddedRef.current();
    }
  };
  useEffect(() => {
    mounted.current = true;
    poll();
    return () => { mounted.current = false; clearTimeout(timer.current); };
  }, []);

  const transports = session.transports;
  const is1812 = isSeries1812(systemFamily);
  const defaultPort = defaultNetPortFor(systemFamily);
  const direct = isDirectConnType(connType);
  const client = isClientConnType(connType);
  const webSerialSupported = isWebSerialSupported();
  const availableConnTypes = connTypeOptions(transports, null, webSerialSupported, systemFamily);

  const changeSystemFamily = (nextFamily: SystemFamily) => {
    const nextOptions = connTypeOptions(transports, null, webSerialSupported, nextFamily);
    const nextConnType = nextOptions.includes(connType) ? connType : (nextOptions[0] ?? DEFAULT_CONN_TYPE);
    const prevDefaultPort = String(defaultNetPortFor(systemFamily));
    const nextDefaultPort = String(defaultNetPortFor(nextFamily));
    setSystemFamily(nextFamily);
    setConnType(nextConnType);
    setForm((prev) => ({
      ...prev,
      netPort: !prev.netPort.trim() || prev.netPort.trim() === prevDefaultPort ? nextDefaultPort : prev.netPort,
    }));
    if (nextFamily === 'series1812') {
      setFlowControl('none');
      setCfg((prev) => ({
        ...prev,
        modelNumber: !prev.modelNumber || prev.modelNumber === session.defaults.modelNumber ? '1812' : prev.modelNumber,
      }));
    } else {
      setFlowControl('hardware');
      setCfg((prev) => ({
        ...prev,
        modelNumber: !prev.modelNumber || prev.modelNumber === '1812' ? (session.defaults.modelNumber || '') : prev.modelNumber,
      }));
    }
    setError('');
    setSerialLog([]);
    setSerialProgress(null);
  };

  async function add(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (client) {
      if (!webSerialSupported) {
        setError(LOCAL_SERIAL_UNSUPPORTED_NOTE);
        return;
      }
      const code = form.masterCode.trim();
      if (!/^\d{4}$/.test(code)) {
        setError('Master code must be 4 digits.');
        return;
      }
      setError('');
      // CRITICAL: requestSerialPort() must be called inside the click/submit gesture before any await!
      let port: SerialPort;
      try {
        port = await requestSerialPort();
      } catch (err) {
        const name = (err as { name?: string } | null)?.name;
        if (name !== 'NotFoundError') setError(errorText(err));
        return;
      }
      const baudRate: SerialBaudRate = Number(form.serialBaud) === 9600 ? 9600 : 19200;
      const controller = new AbortController();
      serialAbortRef.current = controller;
      setBusy(true);
      setSerialLog([]);
      setSerialProgress(null);
      try {
        const serialCfg = is1812
          ? Object.fromEntries(SERIES1812_GATE_CONFIG_KEYS.map((key) => [key, cfg[key] ?? '']))
          : { ...cfg, areaCodes: '255 Area Codes' };
        const reply = await runWebSerialAddGate({
          port,
          baudRate,
          flowControl,
          masterCode: code,
          phoneNumber: form.phoneNumber,
          systemFamily,
          gateConfig: serialCfg,
          signal: controller.signal,
          onLog: (line) => setSerialLog((prev) => [...prev.slice(-199), line]),
          onProgress: setSerialProgress,
        });
        saveWebSerialPrefs(reply.phoneNumber, { baudRate, flowControl });
        resetForm();
        onAddedRef.current(reply.phoneNumber);
      } catch (err) {
        setError(controller.signal.aborted ? 'Gate add cancelled.' : errorText(err));
      } finally {
        serialAbortRef.current = null;
        setBusy(false);
      }
      return;
    }

    setError('');
    setBusy(true);
    const submitCfg = is1812
      ? Object.fromEntries(SERIES1812_GATE_CONFIG_KEYS.map((key) => [key, cfg[key] ?? '']))
      : cfg;
    try {
      await api('POST', '/api/gates', addGatePayload(form, connType, submitCfg, systemFamily));
      setJob(null);
      checking.current = true;
      poll();
    } catch (err) { setError(errorText(err)); setBusy(false); }
  }

  const running = job && job.state === 'running';
  const phoneOptional = direct || client || Boolean(form.dksPhone.trim());
  const allowedPorts = transports?.allowedPorts ?? [];
  return (
    <form onSubmit={add} autoComplete="off">
      <Stack spacing={2}>
        <Typography variant="h6" component="h2">Add a gate</Typography>
        <Typography variant="body2" color="text.secondary">
          {client
            ? 'Connect your computer to the entry panel with a USB-to-RS-232 adapter. The browser pulls the initial board image; only when that works is the gate added, with you as its admin.'
            : direct
              ? 'Enter the gate\'s details. This server connects to the gate directly and pulls the residents; only when that works is the gate added, with you as its admin.'
              : 'Enter the gate\'s details. The app signs in to DKS Cloud with the gate\'s DKS login and pulls the residents; only when that works is the gate added, with you as its admin.'}
          {' '}If the gate is already managed here, ask one of its gate admins to add you instead.
        </Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
          <Box sx={{ gridColumn: '1 / -1' }}>
            <Field label="System family">
              <Choice
                value={systemFamily}
                ariaLabel="System family"
                disabled={busy}
                options={SYSTEM_FAMILY_OPTIONS}
                onChange={(next) => changeSystemFamily(next as SystemFamily)}
              />
            </Field>
          </Box>
          <Box sx={{ gridColumn: '1 / -1' }}>
            <Field label="Connection type" help="connType">
              <Choice
                value={connType}
                ariaLabel="Connection type"
                disabled={busy}
                options={availableConnTypes.map((type) => [type, CONN_TYPE_LABELS[type]] as const)}
                onChange={(next) => {
                  const nextType = next as ConnType;
                  setConnType(nextType);
                  if (isClientConnType(nextType) && !is1812) {
                    setCfg((prev) => ({ ...prev, areaCodes: '255 Area Codes' }));
                  }
                  setError('');
                  setSerialLog([]);
                  setSerialProgress(null);
                }}
              />
              <Typography variant="caption" color="text.secondary">{CONN_TYPE_HELP[connType]}</Typography>
            </Field>
          </Box>
          <Field label={phoneOptional ? 'System phone (optional)' : 'System phone'} help="systemPhone">
            <TextField
              value={form.phoneNumber}
              onChange={(event) => set('phoneNumber', event.target.value)}
              required={!phoneOptional}
              fullWidth
              helperText={phoneOptional ? 'Leave blank to assign an internal ID' : undefined}
              slotProps={{ htmlInput: { inputMode: 'tel' } }}
              disabled={busy}
            />
          </Field>
          <Field label="Master code" help="gateMasterCode">
            <TextField
              type="password"
              value={form.masterCode}
              onChange={(event) => set('masterCode', event.target.value)}
              required
              fullWidth
              slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 4 } }}
              autoComplete="off"
              disabled={busy}
            />
          </Field>
          {connType === 'network_tcp' && (
            <>
              <Field label="Host / IP">
                <TextField
                  value={form.netHost}
                  onChange={(event) => set('netHost', event.target.value)}
                  required
                  fullWidth
                  autoComplete="off"
                  slotProps={{ htmlInput: { 'aria-label': 'Host / IP' } }}
                  disabled={busy}
                />
              </Field>
              <Field label="Port">
                <TextField
                  value={form.netPort}
                  placeholder={String(defaultPort)}
                  onChange={(event) => set('netPort', event.target.value)}
                  fullWidth
                  helperText={allowedPorts.length > 0 ? `Default: ${defaultPort} · Allowed: ${allowedPorts.join(', ')}` : `Default: ${defaultPort}`}
                  slotProps={{ htmlInput: { inputMode: 'numeric', 'aria-label': 'Port' } }}
                  disabled={busy}
                />
              </Field>
            </>
          )}
          {connType === 'rs232' && (
            <>
              <Field label="Serial device">
                <TextField
                  value={form.serialDevice}
                  onChange={(event) => set('serialDevice', event.target.value)}
                  required
                  fullWidth
                  placeholder="/dev/ttyUSB0 or COM3"
                  autoComplete="off"
                  slotProps={{ htmlInput: { 'aria-label': 'Serial device' } }}
                  disabled={busy}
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
            <>
              <Field label="Bridge Device ID (16 hex)">
                <TextField
                  value={form.bridgeDevice ?? ''}
                  onChange={(event) => set('bridgeDevice', event.target.value)}
                  required
                  fullWidth
                  placeholder="0123456789ABCDEF"
                  autoComplete="off"
                  slotProps={{ htmlInput: { maxLength: 24, 'aria-label': 'Bridge Device ID' } }}
                  disabled={busy}
                />
              </Field>
              <Field label="Claim code">
                <TextField
                  value={form.bridgeClaimCode ?? ''}
                  onChange={(event) => set('bridgeClaimCode', formatClaimCode(event.target.value))}
                  required
                  fullWidth
                  placeholder="XXXX-XXXX"
                  autoComplete="off"
                  slotProps={{ htmlInput: { maxLength: 9, 'aria-label': 'Claim code' } }}
                  disabled={busy}
                />
              </Field>
              <Box sx={{ gridColumn: '1 / -1' }}>
                <Field label="Bridge name (optional)">
                  <TextField
                    value={form.bridgeName ?? ''}
                    onChange={(event) => set('bridgeName', event.target.value)}
                    fullWidth
                    placeholder="Main Gate Bridge"
                    autoComplete="off"
                    slotProps={{ htmlInput: { maxLength: 64, 'aria-label': 'Bridge name' } }}
                    disabled={busy}
                  />
                </Field>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
                  Or add this gate with another connection type first and register its bridge in System Settings → Bridge devices.
                </Typography>
              </Box>
            </>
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
              <Field label="Flow control">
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
              <Field label="DKS user" help="dksLogin">
                <TextField
                  value={form.dksUser}
                  onChange={(event) => set('dksUser', event.target.value)}
                  required
                  fullWidth
                  autoComplete="off"
                  disabled={busy}
                />
              </Field>
              <Field label="DKS password" help="dksLogin">
                <TextField
                  type="password"
                  value={form.dksPassword}
                  onChange={(event) => set('dksPassword', event.target.value)}
                  required
                  fullWidth
                  autoComplete="new-password"
                  disabled={busy}
                />
              </Field>
              <Field label="DKS System Phone (optional)" help="dksPhone">
                <TextField
                  value={form.dksPhone}
                  onChange={(event) => set('dksPhone', event.target.value)}
                  fullWidth
                  helperText="Optional — only if this panel shares a DKS System ID with another gate"
                  slotProps={{ htmlInput: { inputMode: 'tel', 'aria-label': 'DKS System Phone' } }}
                  disabled={busy}
                />
              </Field>
            </>
          )}
        </Box>
        {client && !webSerialSupported && (
          <Alert severity="info">
            Adding a Local RS-232 gate requires desktop Chrome, Edge, or Opera over HTTPS (or localhost) with a USB-to-RS-232 adapter.
          </Alert>
        )}
        <Typography variant="body2" sx={{ fontWeight: 500 }}>Gate configuration (must match the gate)</Typography>
        <ConfigFields config={cfg} onChange={setCfg} disabled={busy} lock255AreaCodes={client} systemFamily={systemFamily} />
        <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Button type="submit" variant="contained" loading={busy} disabled={busy || (client && !webSerialSupported)}>
            {client ? 'Select Serial Port & Pull Gate' : 'Add gate'}
          </Button>
          {client && busy && (
            <Button variant="outlined" color="error" onClick={() => serialAbortRef.current?.abort()}>
              Cancel
            </Button>
          )}
        </Stack>
        {error && <Alert severity="error">{error}</Alert>}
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
        {!client && job && (
          <Alert severity={running ? 'info' : job.state === 'done' ? 'success' : 'error'}>
            {running ? `Checking gate ${job.phoneNumber}: ${job.log.length ? job.log[job.log.length - 1].replace(/^\S+\s+\S+\s+/, '') : 'starting…'}`
              : job.state === 'done' ? `Gate ${job.phoneNumber} added. You are its admin.`
                : `Gate ${job.phoneNumber} was not added: ${job.error || 'the check failed'}`}
          </Alert>
        )}
      </Stack>
    </form>
  );
}

const LONG_PRESS_MS = 450;
const LONG_PRESS_MOVE_TOLERANCE = 10;

interface GatesProps {
  session: SignedIn;
  autoOpen?: boolean;
  initialSettings?: boolean;
  socialLinkNotice?: SocialHashNotice | null;
  onDismissSocialLinkNotice?: () => void;
  onChange: () => void;
}

/**
 * The signed-in user's gates (open or leave one), User Settings, and adding a gate.
 *
 * @param props - Component props.
 * @param props.session - Authenticated user or API-key session.
 * @param [props.autoOpen] - Automatically open the single gate for resident-only users right after sign-in.
 * @param props.onChange - Callback invoked when the value changes.
 * @returns Rendered React element.
 */
export function Gates({
  session,
  autoOpen = false,
  initialSettings = false,
  socialLinkNotice = null,
  onDismissSocialLinkNotice,
  onChange,
}: GatesProps) {
  const isDark = useTheme().palette.mode === 'dark';
  const [gates, setGates] = useState<GateInfo[] | null>(null);
  const [error, setError] = useState('');
  const [settings, setSettings] = useState(initialSettings);
  const [addSheetOpen, setAddSheetOpen] = useState(false);
  const [selectedGatePhone, setSelectedGatePhone] = useState<string | null>(null);
  const longPressTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const longPressStart = useRef<{ x: number; y: number } | null>(null);
  const longPressTriggered = useRef(false);
  const cancelLongPress = () => {
    clearTimeout(longPressTimer.current);
    longPressTimer.current = undefined;
    longPressStart.current = null;
  };
  useEffect(() => () => clearTimeout(longPressTimer.current), []);
  useEffect(() => { if (settings || addSheetOpen) setSelectedGatePhone(null); }, [settings, addSheetOpen]);
  const phone = usePhone();
  useBackLayer(settings, () => setSettings(false));
  useBackLayer(addSheetOpen, () => setAddSheetOpen(false));
  useBackLayer(phone && selectedGatePhone !== null, () => setSelectedGatePhone(null));
  const autoOpened = useRef(false);
  const loadReqId = useRef(0);
  const [dialog, confirm] = useConfirm();

  const load = () => {
    const id = ++loadReqId.current;
    const trace = startWebTrace('screen_refresh');
    trace?.putAttribute('screen', 'gate_picker');
    return api<{ gates: GateInfo[] }>('GET', '/api/gates').then(
      (reply) => {
        if (loadReqId.current === id) {
          setGates(reply.gates);
          trace?.putAttribute('result', 'success');
          trace?.putMetric('gate_count', reply.gates.length);
        } else {
          trace?.putAttribute('result', 'superseded');
        }
        trace?.stop();
      },
      (err) => {
        if (loadReqId.current === id) {
          setError(errorText(err));
          trace?.putAttribute('result', 'error');
        } else {
          trace?.putAttribute('result', 'superseded');
        }
        trace?.stop();
      },
    );
  };
  useEffect(() => { load(); }, []);

  const selectGate = async (gate: GateInfo, trigger: 'manual' | 'auto') => {
    const trace = startWebTrace('gate_select');
    trace?.putAttribute('trigger', trigger);
    trace?.putAttribute('role', gate.role);
    try {
      await api('PUT', '/api/session/gate', { phoneNumber: gate.phoneNumber });
      trace?.putAttribute('result', 'success');
      onChange();
    } catch (err) {
      trace?.putAttribute('result', 'error');
      throw err;
    } finally {
      trace?.stop();
    }
  };

  useEffect(() => {
    if (!autoOpen || autoOpened.current || !session.isResidentOnly || !gates || gates.length !== 1) return;
    autoOpened.current = true;
    selectGate(gates[0], 'auto').catch((err) => setError(errorText(err)));
  }, [autoOpen, session.isResidentOnly, gates, onChange]);

  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    try { await fn(); } catch (err) { setError(errorText(err)); }
  };

  const open = (gate: GateInfo) => run(() => selectGate(gate, 'manual'));
  const isBannerCard = (gate: GateInfo) => resolveBrandAsset({
    surface: 'compact',
    isDark,
    logoMode: gate.logoMode,
    logoUrl: gate.logoUrl,
    logoDarkUrl: gate.logoDarkUrl,
    bannerUrl: gate.bannerUrl,
    bannerDarkUrl: gate.bannerDarkUrl,
  }).isBanner;

  const leave = async (gate: GateInfo) => {
    if (!await confirm({ title: `Leave ${gateLabel(gate)}?`, action: 'Leave', color: 'red',
      body: 'You will no longer see this gate. Its data stays for its other users. A gate admin can add you again.' })) return;
    setSelectedGatePhone(null);
    await run(() => api('DELETE', `/api/gates/${encodeURIComponent(gate.phoneNumber)}`));
    load();
  };

  const signOut = () => run(async () => { await api('DELETE', '/api/session'); onChange(); });
  const toggleTheme = () => run(async () => { await api('PUT', '/api/me', { dark: !session.dark }); onChange(); });

  const startGateLongPress = (gate: GateInfo) => (event: PointerEvent<HTMLButtonElement>) => {
    if (gate.role === 'resident') return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    longPressTriggered.current = false;
    longPressStart.current = { x: event.clientX, y: event.clientY };
    clearTimeout(longPressTimer.current);
    longPressTimer.current = setTimeout(() => {
      longPressTriggered.current = true;
      setSelectedGatePhone(gate.phoneNumber);
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try { navigator.vibrate(15); } catch { /* ignore unsupported haptics */ }
      }
    }, LONG_PRESS_MS);
  };

  const moveGateLongPress = (event: PointerEvent<HTMLButtonElement>) => {
    if (!longPressStart.current) return;
    if (Math.hypot(event.clientX - longPressStart.current.x, event.clientY - longPressStart.current.y) > LONG_PRESS_MOVE_TOLERANCE) {
      cancelLongPress();
    }
  };

  if (phone) {
    return (
      <Box
        onClick={() => { if (selectedGatePhone !== null) setSelectedGatePhone(null); }}
        sx={{ minHeight: '100dvh', bgcolor: 'var(--md-surface)' }}
      >
        {dialog}
        <AppBar
          position="sticky"
          color="default"
          elevation={0}
          sx={{ bgcolor: 'var(--md-surface)', color: 'text.primary', borderBottom: 'none', pt: 'env(safe-area-inset-top)' }}
        >
          <Toolbar sx={{ minHeight: '64px !important', px: settings ? 0.5 : 2, gap: 0.5 }}>
            {settings && (
              <IconButton aria-label="Back to gates" onClick={() => setSettings(false)} sx={{ color: 'text.primary' }}>
                <ArrowBackIcon />
              </IconButton>
            )}
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography noWrap sx={{ fontSize: '1.375rem', lineHeight: 1.25, fontWeight: 500 }}>
                {settings ? 'User Settings' : 'Your Gates'}
              </Typography>
              <Typography noWrap sx={{ fontSize: '0.75rem', lineHeight: 1.33, fontWeight: 500, color: 'text.secondary' }}>
                {session.user}
              </Typography>
            </Box>
            {!settings && (
              <>
                <IconButton aria-label="User Settings" onClick={() => setSettings(true)} sx={{ color: 'text.primary' }}>
                  <PersonOutlinedIcon />
                </IconButton>
                <IconButton aria-label="Toggle dark mode" onClick={toggleTheme} sx={{ color: 'text.primary' }}>
                  <Brightness6OutlinedIcon />
                </IconButton>
                <IconButton aria-label="Sign out" onClick={signOut} sx={{ color: 'text.primary' }}>
                  <LogoutOutlinedIcon />
                </IconButton>
              </>
            )}
          </Toolbar>
        </AppBar>

        <Box sx={{ px: 2, pt: 1.5, pb: 'calc(env(safe-area-inset-bottom) + 96px)' }}>
          {settings ? (
            <UserSettings
              session={session}
              onSaved={onChange}
              onSignOut={signOut}
              socialLinkNotice={socialLinkNotice}
              onDismissSocialLinkNotice={onDismissSocialLinkNotice}
            />
          ) : (
            <Stack spacing={1.5}>
              {session.hasHiddenStaffGates && <HiddenStaffGatesBanner onSignOut={signOut} />}
              {error && <Alert severity="error">{error}</Alert>}
              {gates && !gates.length && (
                <Paper elevation={0} sx={{ p: 2, borderRadius: '12px', bgcolor: 'var(--md-surface-low)' }}>
                  <Typography variant="subtitle1" sx={{ fontWeight: 500, mb: 0.5 }}>No gates yet</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {session.isResidentOnly
                      ? 'Ask your property manager to enable Resident Portal access for your unit.'
                      : 'Tap + Add gate below using the gate phone number, master code, and DKS Cloud login.'}
                  </Typography>
                </Paper>
              )}
              {(gates || []).map((gate) => {
                const isSelected = selectedGatePhone === gate.phoneNumber && gate.role !== 'resident';
                const isBanner = isBannerCard(gate);
                return (
                  <Stack key={gate.phoneNumber} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    <Paper
                      elevation={0}
                      sx={{
                        flex: 1,
                        minWidth: 0,
                        borderRadius: '12px',
                        bgcolor: isSelected ? 'var(--md-secondary-container)' : 'var(--md-surface-low)',
                        outline: isSelected ? '1.5px solid' : 'none',
                        outlineColor: 'primary.main',
                        overflow: 'hidden',
                        transition: 'background-color 150ms ease',
                      }}
                    >
                      <ButtonBase
                        type="button"
                        onPointerDown={startGateLongPress(gate)}
                        onPointerMove={moveGateLongPress}
                        onPointerUp={cancelLongPress}
                        onPointerCancel={cancelLongPress}
                        onPointerLeave={cancelLongPress}
                        onContextMenu={(event) => { if (gate.role !== 'resident') event.preventDefault(); }}
                        onClick={(event) => {
                          event.stopPropagation();
                          if (longPressTriggered.current) {
                            longPressTriggered.current = false;
                            return;
                          }
                          if (selectedGatePhone !== null) {
                            setSelectedGatePhone(null);
                            return;
                          }
                          open(gate);
                        }}
                        sx={{
                          width: '100%',
                          textAlign: 'left',
                          p: 2,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 1.5,
                          userSelect: 'none',
                          WebkitTouchCallout: 'none',
                        }}
                      >
                        <Stack spacing={0.75} sx={{ flex: 1, minWidth: 0 }}>
                          <GateBrandHeader
                            siteName={gateLabel(gate)}
                            logoUrl={gate.logoUrl}
                            logoDarkUrl={gate.logoDarkUrl}
                            bannerUrl={gate.bannerUrl}
                            bannerDarkUrl={gate.bannerDarkUrl}
                            logoMode={gate.logoMode}
                            surface="compact"
                            maxHeight={isBanner ? 44 : 32}
                            maxWidth={isBanner ? 260 : 92}
                            noWrap
                            titleSx={{ fontSize: '1rem', fontWeight: 500, lineHeight: 1.35 }}
                            fallback={<FenceOutlinedIcon sx={{ color: 'primary.main', flexShrink: 0 }} />}
                          />
                          <Stack direction="row" sx={{ gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                            <Chip size="small" label={fmtPhone(gate.phoneNumber)} sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }} />
                            <Chip size="small" color={roleColor(gate.role)} label={roleLabel(gate.role)} sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }} />
                            {isSeries1812(gate) && (
                              <Chip size="small" variant="outlined" color="info" label="1812" sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }} />
                            )}
                            {gate.connType && gate.connType !== DEFAULT_CONN_TYPE && (
                              <Chip size="small" variant="outlined" label={CONN_TYPE_LABELS[gate.connType] ?? gate.connType} sx={{ height: 26, fontSize: '0.75rem', fontWeight: 500 }} />
                            )}
                          </Stack>
                        </Stack>
                        <ChevronRightIcon sx={{ color: 'text.secondary', flexShrink: 0 }} />
                      </ButtonBase>
                    </Paper>
                    {isSelected && (
                      <IconButton
                        aria-label={`Leave ${gateLabel(gate)}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          void leave(gate);
                        }}
                        sx={{
                          width: 48,
                          height: 48,
                          borderRadius: '12px',
                          flexShrink: 0,
                          bgcolor: 'var(--md-error-container)',
                          color: 'var(--md-on-error-container)',
                          '&:hover': { bgcolor: 'var(--md-error-container)', filter: 'brightness(0.95)' },
                        }}
                      >
                        <MeetingRoomOutlinedIcon />
                      </IconButton>
                    )}
                  </Stack>
                );
              })}
            </Stack>
          )}
        </Box>

        {!settings && !session.isResidentOnly && (
          <>
            <Fab
              variant="extended"
              onClick={() => setAddSheetOpen(true)}
              sx={{
                position: 'fixed',
                right: 'calc(env(safe-area-inset-right) + 16px)',
                bottom: 'calc(env(safe-area-inset-bottom) + 20px)',
                zIndex: 1050,
                height: 56,
                borderRadius: '16px',
                bgcolor: 'var(--md-primary-container)',
                color: 'var(--md-on-primary-container)',
                textTransform: 'none',
                fontWeight: 600,
                px: 2.25,
                boxShadow: 3,
                '&:hover': { bgcolor: 'var(--md-primary-container)', filter: 'brightness(0.96)' },
              }}
            >
              <AddIcon sx={{ mr: 1 }} />
              Add gate
            </Fab>
            <Drawer
              anchor="bottom"
              open={addSheetOpen}
              onClose={() => setAddSheetOpen(false)}
              slotProps={{
                paper: {
                  sx: {
                    maxHeight: '92dvh',
                    overflowY: 'auto',
                    borderTopLeftRadius: 28,
                    borderTopRightRadius: 28,
                    bgcolor: 'var(--md-surface-low)',
                    pb: 'env(safe-area-inset-bottom)',
                  },
                },
              }}
            >
              <Box sx={{ width: 32, height: 4, borderRadius: 2, bgcolor: 'text.disabled', mx: 'auto', mt: 1.5, mb: 0.5, opacity: 0.4 }} />
              <Box sx={{ px: 2.5, py: 1.5 }}>
                <AddGate
                  session={session}
                  onAdded={(openedPhoneNumber) => {
                    setAddSheetOpen(false);
                    if (openedPhoneNumber) {
                      void run(async () => {
                        await api('PUT', '/api/session/gate', { phoneNumber: openedPhoneNumber });
                        onChange();
                      });
                    } else {
                      void load();
                    }
                  }}
                />
              </Box>
            </Drawer>
          </>
        )}
      </Box>
    );
  }

  return (
    <Container maxWidth="md" sx={{ px: { xs: 2, sm: 3 }, pt: { xs: 3, sm: 5 }, pb: 4 }}>
      {dialog}
      <Paper elevation={0} sx={{
        p: { xs: 0, sm: 3 },
        border: 'none',
        borderRadius: '16px',
        bgcolor: { xs: 'transparent', sm: 'var(--md-surface-high)' },
      }}>
        <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', mb: 3 }}>
          <Typography variant="h5" component="h1">{settings ? 'User Settings' : 'Your Gates'}</Typography>
          <Typography variant="body2" color="text.secondary">{session.user}</Typography>
          <Box sx={{ flexGrow: 1 }} />
          <Link href="/help" target="_blank" rel="noopener" variant="body2">Help</Link>
          <Button variant="outlined" color="inherit" size="small" onClick={() => setSettings(!settings)}>
            {settings ? 'Back to gates' : 'User Settings'}
          </Button>
          <Button variant="outlined" color="inherit" size="small" onClick={signOut}>Sign out</Button>
        </Stack>
        {settings ? (
          <UserSettings
            session={session}
            onSaved={onChange}
            onSignOut={signOut}
            socialLinkNotice={socialLinkNotice}
            onDismissSocialLinkNotice={onDismissSocialLinkNotice}
          />
        ) : (
          <>
            {session.hasHiddenStaffGates && (
              <Box sx={{ mb: 2 }}>
                <HiddenStaffGatesBanner onSignOut={signOut} />
              </Box>
            )}
            {gates && !gates.length && (
              <Typography color="text.secondary">No gates yet. Add one below, or ask a gate admin to add you to theirs.</Typography>
            )}
            <Stack spacing={1.5}>
              {(gates || []).map((gate) => {
                const isBanner = isBannerCard(gate);
                return (
                  <Stack key={gate.phoneNumber} direction={{ xs: 'column', sm: 'row' }} spacing={0.75} sx={{ alignItems: { xs: 'stretch', sm: 'stretch' } }}>
                    <Paper elevation={0} sx={{ flex: 1, minWidth: 0, borderRadius: '12px', bgcolor: 'var(--md-surface-lowest)', overflow: 'hidden' }}>
                      <ButtonBase
                        type="button"
                        onClick={() => open(gate)}
                        sx={{ width: '100%', textAlign: 'left', p: 2, display: 'flex', alignItems: 'center', gap: 1.5 }}
                      >
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <GateBrandHeader
                            siteName={gateLabel(gate)}
                            logoUrl={gate.logoUrl}
                            logoDarkUrl={gate.logoDarkUrl}
                            bannerUrl={gate.bannerUrl}
                            bannerDarkUrl={gate.bannerDarkUrl}
                            logoMode={gate.logoMode}
                            surface="compact"
                            maxHeight={isBanner ? 48 : 36}
                            maxWidth={isBanner ? 320 : 180}
                            titleVariant="subtitle1"
                            titleSx={{ fontWeight: 600, overflowWrap: 'anywhere' }}
                            fallback={<FenceOutlinedIcon sx={{ color: 'primary.main', flexShrink: 0 }} />}
                          />
                        </Box>
                        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexShrink: 0, flexWrap: 'wrap' }} useFlexGap>
                          <Chip size="small" label={fmtPhone(gate.phoneNumber)} sx={{ fontWeight: 500 }} />
                          <Chip size="small" label={roleLabel(gate.role)} color={roleColor(gate.role)} />
                          {isSeries1812(gate) && (
                            <Chip size="small" variant="outlined" color="info" label="1812" sx={{ fontWeight: 500 }} />
                          )}
                          {gate.connType && gate.connType !== DEFAULT_CONN_TYPE && (
                            <Chip size="small" variant="outlined" label={CONN_TYPE_LABELS[gate.connType] ?? gate.connType} sx={{ fontWeight: 500 }} />
                          )}
                          <ChevronRightIcon color="action" aria-hidden="true" />
                        </Stack>
                      </ButtonBase>
                    </Paper>
                    {gate.role !== 'resident' && (
                      <Button variant="text" color="error" size="small"
                        sx={{ alignSelf: { xs: 'flex-end', sm: 'center' }, flexShrink: 0 }} onClick={() => leave(gate)}>
                        Leave
                      </Button>
                    )}
                  </Stack>
                );
              })}
            </Stack>
            {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
            {!session.isResidentOnly && (
              <>
                <Divider sx={{ my: 3 }} />
                <AddGate
                  session={session}
                  onAdded={(openedPhoneNumber) => {
                    if (openedPhoneNumber) {
                      void run(async () => {
                        await api('PUT', '/api/session/gate', { phoneNumber: openedPhoneNumber });
                        onChange();
                      });
                    } else {
                      void load();
                    }
                  }}
                />
              </>
            )}
          </>
        )}
      </Paper>
    </Container>
  );
}
