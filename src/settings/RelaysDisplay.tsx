import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Card,
  CardContent,
  Chip,
  Drawer,
  FormControl,
  FormControlLabel,
  IconButton,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import LockOpenOutlinedIcon from '@mui/icons-material/LockOpenOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import UsbIcon from '@mui/icons-material/Usb';
import type { ConnType, GateCapabilities, GatePrefs, Relay, RelayTimer, SystemFamily } from '../types.ts';
import { errorText, useIsAdmin, useReadOnly, type GateApi } from '../api.ts';
import { useBackLayer } from '../back.ts';
import { detectWebSurface, startWebTrace } from '../firebase.ts';
import { useConfirm } from '../Confirm.tsx';
import { openableRelaysOf, trackerOf } from '../format.ts';
import { isClientConnType, isSeries1812, liveRelaysUnavailableNote, LOCAL_SERIAL_UNSUPPORTED_NOTE, normalizeCapabilities } from '../lib/shared.ts';
import { isWebSerialSupported } from '../serial/web-serial-stream.ts';
import { GateSettingsEditor } from './GateSettingsEditor.tsx';
import { RelayNameBox } from './LocalPrefs.tsx';
import { HelpTip } from '../HelpTip.tsx';
import { usePhone } from '../phone.ts';
import { useGateSettings, type GateSettings } from './useGateSettings.ts';
import {
  build1812RelayNamePatch,
  relayNameMaxLength,
  SERIES1812_TCP_EMAIL_PAUSE_NOTE,
} from './relayNames1812.ts';

interface Common {
  gapi: GateApi;
  onReload: () => Promise<void>;
}

interface LiveRelaysProps {
  gapi: GateApi;
  labels: Record<string, string>;
  relays: number[];
  commandRelays: number[];
  maxRelays: number;
  systemFamily?: SystemFamily;
  connType?: ConnType;
  onOpenWebSerialRelays?: () => void;
}

const HOLD_OPTIONS: [string, string][] = [
  ['15', 'Auto-release after 15 min'],
  ['30', 'Auto-release after 30 min'],
  ['60', 'Auto-release after 1 hour'],
  ['120', 'Auto-release after 2 hours'],
  ['240', 'Auto-release after 4 hours'],
  ['0', 'Hold until manually released'],
];

const SHEET_HOLD_OPTIONS: [string, string][] = [
  ['15', '15 min'],
  ['30', '30 min'],
  ['60', '1 hour'],
  ['120', '2 hours'],
  ['240', '4 hours'],
  ['0', 'Until released'],
];

/** Formats remaining time until `releaseAt` as a concise countdown string. */
function countdownText(releaseAt: string, nowMs: number): string {
  const remaining = Math.max(0, new Date(releaseAt).getTime() - nowMs);
  const mins = Math.ceil(remaining / 60000);
  if (mins <= 0) return 'releasing soon';
  if (mins < 60) return `${mins}m left`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${hours}h ${rem}m left` : `${hours}h left`;
}

/** Formats remaining auto-release countdown for mobile sheet status pills. */
function autoReleasePillText(releaseAt: string, nowMs: number): string {
  const remaining = Math.max(0, new Date(releaseAt).getTime() - nowMs);
  const mins = Math.ceil(remaining / 60000);
  if (mins <= 0) return 'Auto-release soon';
  if (mins < 60) return `Auto-release in ${mins}m`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `Auto-release in ${hours}h ${rem}m` : `Auto-release in ${hours}h`;
}

const relayCodesMap = (list: Relay[], maxRelays: number) => Object.fromEntries(
  Array.from({ length: maxRelays }, (_, i) => [i, list.find((relay) => relay.relay === i)?.code ?? '2']),
);

/**
 * Shared live relay state & actions hook used by both the desktop LiveRelays card and the mobile LiveRelaysSheet drawer.
 */
function useLiveRelays(
  gapi: GateApi,
  labels: Record<string, string>,
  active: boolean,
  maxRelays: number,
  autoRefresh: boolean,
) {
  const [state, setState] = useState<Record<number, string> | null>(null);
  const [timers, setTimers] = useState<RelayTimer[]>([]);
  const [holdMinutes, setHoldMinutes] = useState('30');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [dialog, confirm] = useConfirm();

  useEffect(() => {
    if (!active || !timers.length) return;
    const interval = setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(interval);
  }, [active, timers.length]);

  const refresh = useCallback(async () => {
    setBusy(true);
    setError('');
    setInfo('Asking the gate…');
    const trace = startWebTrace('relay_status_refresh');
    trace?.putAttribute('surface', detectWebSurface());
    try {
      const reply = await gapi<{ checkedAt: string; relays: Relay[]; timers?: RelayTimer[] }>('GET', '/relays');
      setState(relayCodesMap(reply.relays, maxRelays));
      setTimers(reply.timers || []);
      setNowMs(Date.now());
      setInfo(`Checked ${new Date(reply.checkedAt).toLocaleTimeString()}`);
      trace?.putAttribute('result', 'success');
      trace?.putMetric('active_timers', (reply.timers || []).length);
    } catch (err) {
      trace?.putAttribute('result', 'error');
      setInfo('');
      setError(errorText(err));
    } finally {
      trace?.stop();
      setBusy(false);
    }
  }, [gapi, maxRelays]);

  useEffect(() => {
    if (active && autoRefresh) void refresh();
  }, [active, autoRefresh, refresh]);

  async function toggle(i: number) {
    if (!state) return;
    const on = state[i] !== '1';
    const minutes = Number(holdMinutes);
    const bodyText = on
      ? (minutes > 0
        ? `This holds ${labels[i] || `Relay ${i}`} open immediately and automatically releases it in ${minutes} minutes.`
        : 'This changes the gate immediately and holds it open until manually released.')
      : 'This releases the relay immediately.';
    if (!await confirm({ title: `${on ? 'HOLD OPEN' : 'Release'} ${labels[i] || `Relay ${i}`} now?`, action: on ? 'Hold open' : 'Release', color: on ? 'red' : 'blue',
      body: bodyText })) return;
    setBusy(true);
    setError('');
    setInfo(on ? 'Holding open…' : 'Releasing…');
    const timed = on && minutes > 0;
    const trace = startWebTrace('relay_control');
    trace?.putAttribute('action', on ? 'hold_open' : 'release');
    trace?.putAttribute('timed', timed ? 'yes' : 'no');
    trace?.putAttribute('surface', detectWebSurface());
    if (timed) trace?.putMetric('hold_minutes', minutes);
    try {
      const payload: Record<string, unknown> = { [i]: on, ...(timed ? { holdMinutes: minutes } : {}) };
      const reply = await gapi<{ after: Relay[]; reply: string; timers?: RelayTimer[] }>('PUT', '/relays', payload);
      setState(relayCodesMap(reply.after, maxRelays));
      setTimers(reply.timers || []);
      setNowMs(Date.now());
      setInfo(`Done (${reply.reply || 'ok'}) · ${new Date().toLocaleTimeString()}`);
      trace?.putAttribute('result', 'success');
    } catch (err) {
      trace?.putAttribute('result', 'error');
      setInfo('');
      setError(errorText(err));
    } finally {
      trace?.stop();
      setBusy(false);
    }
  }

  async function cancelTimer(relayNum: number) {
    setBusy(true);
    setError('');
    const trace = startWebTrace('relay_control');
    trace?.putAttribute('action', 'cancel_timer');
    trace?.putAttribute('surface', detectWebSurface());
    try {
      const reply = await gapi<{ timers: RelayTimer[] }>('DELETE', `/relays/${relayNum}/timer`);
      setTimers(reply.timers || []);
      setInfo(`Auto-release timer cancelled on ${labels[relayNum] || `Relay ${relayNum}`}`);
      trace?.putAttribute('result', 'success');
    } catch (err) {
      trace?.putAttribute('result', 'error');
      setInfo('');
      setError(errorText(err));
    } finally {
      trace?.stop();
      setBusy(false);
    }
  }

  return { state, timers, holdMinutes, setHoldMinutes, nowMs, busy, info, error, setError, dialog, refresh, toggle, cancelTimer };
}

/**
 * Live relay control: a button per relay (0-2, plus the Tracker relays when their box is ticked; amber/warning = held
 * open, outlined/default = closed, disabled = not checked or Tracker command relay). Refresh reads GetRelays when the
 * page opens and on demand; tapping a button toggles that relay (SetRelays) right away.
 *
 * @param props - Component props.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.labels - Labels.
 * @param props.relays - Relays.
 * @param props.commandRelays - Relay numbers acting as Tracker command relays (disabled in live control).
 * @returns Rendered React element.
 */
function LiveRelays({ gapi, labels, relays, commandRelays, maxRelays, systemFamily, connType, onOpenWebSerialRelays }: LiveRelaysProps) {
  const isAdmin = useIsAdmin();
  const webSerial = isWebSerialSupported();
  const is1812 = isSeries1812(systemFamily);
  const manualOnly = is1812 && connType === 'network_tcp';
  const { state, timers, holdMinutes, setHoldMinutes, nowMs, busy, info, error, dialog, refresh, toggle, cancelTimer } =
    useLiveRelays(gapi, labels, true, maxRelays, !manualOnly);

  return (
    <Card>
      {dialog}
      <CardContent>
        <Stack spacing={2}>
          <Typography variant="h6" component="h2" sx={{ display: 'flex', alignItems: 'center' }}>
            Live relay control<HelpTip of="liveRelays" />
          </Typography>
          <Typography variant="body2" color="text.secondary">
            <strong>Changes the gate immediately.</strong> Tap a relay to hold it open (highlighted amber) or release it back to closed.
            Choose a hold duration to auto-release the gate automatically so it is never left open by mistake.
          </Typography>
          {manualOnly && <Alert severity="info">{SERIES1812_TCP_EMAIL_PAUSE_NOTE}</Alert>}
          <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Button variant="outlined" color="inherit" onClick={refresh} disabled={busy}>Refresh state</Button>
            <Select
              size="small"
              value={holdMinutes}
              disabled={busy}
              inputProps={{ 'aria-label': 'Hold open duration' }}
              onChange={(event) => setHoldMinutes(String(event.target.value))}
            >
              {HOLD_OPTIONS.map(([val, label]) => <MenuItem key={val} value={val}>{label}</MenuItem>)}
            </Select>
            {!is1812 && isAdmin && webSerial && onOpenWebSerialRelays && (
              <Button
                variant="outlined"
                color="inherit"
                size="small"
                startIcon={<UsbIcon fontSize="small" />}
                onClick={onOpenWebSerialRelays}
                title="Test relays on-site via USB-to-RS-232 (Web Serial)"
              >
                Local RS-232 (Web Serial)
              </Button>
            )}
            {info && <Typography variant="body2" color="text.secondary">{info}</Typography>}
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
          {timers.length > 0 && (
            <Alert severity="warning">
              <Stack spacing={1}>
                {timers.map((timer) => (
                  <Stack key={timer.relay} direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                    <Typography variant="body2">
                      <strong>{labels[timer.relay] || `Relay ${timer.relay}`}</strong> auto-releases at{' '}
                      {new Date(timer.releaseAt).toLocaleTimeString()} ({countdownText(timer.releaseAt, nowMs)})
                      {timer.lastError ? ` — retry failed: ${timer.lastError}` : ''}
                    </Typography>
                    <Button size="small" variant="outlined" color="inherit" disabled={busy || !isAdmin} onClick={() => cancelTimer(timer.relay)}>
                      Cancel timer
                    </Button>
                  </Stack>
                ))}
              </Stack>
            </Alert>
          )}
          <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
            {relays.length === 0 && (
              <Typography variant="body2" color="text.secondary">
                No openable relays are configured for this gate.
              </Typography>
            )}
            {relays.map((i) => {
              const command = commandRelays.includes(i);
              const code = state && !command ? state[i] : null;
              const heldOpen = code === '1';
              const closed = code === '0';
              const timer = timers.find((entry) => entry.relay === i);
              const statusText = command
                ? `Tracker command relay (relays ${i === 1 ? '11-18' : '3-10'})`
                : code === null
                  ? 'Tap Refresh to check'
                  : heldOpen
                    ? 'Held Open — tap to release'
                    : closed
                      ? 'Closed — tap to hold open'
                      : is1812 && code === '2'
                        ? 'Unknown (comm error)'
                        : 'Unknown — refresh';
              return (
                <Button
                  key={i}
                  variant={heldOpen ? 'contained' : 'outlined'}
                  color={heldOpen ? 'warning' : 'inherit'}
                  disabled={busy || !isAdmin || code === null || (is1812 && code === '2')}
                  title={!isAdmin ? 'Only a gate admin can control live relays'
                    : is1812 && code === '2' ? 'Relay status unavailable (comm error); refresh to retry'
                    : !is1812 && command ? `Tracker command relay: it commands relays ${i === 1 ? '11-18' : '3-10'}, so it can't be held open here` : undefined}
                  aria-pressed={code !== null ? heldOpen : undefined}
                  onClick={() => toggle(i)}
                  sx={{
                    width: { xs: '100%', sm: 'auto' },
                    minWidth: { sm: 200 },
                    px: 2,
                    py: 1.5,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    textAlign: 'left',
                  }}
                >
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center', width: '100%' }}>
                    {heldOpen ? <LockOpenOutlinedIcon fontSize="small" /> : <LockOutlinedIcon fontSize="small" color="action" />}
                    <Typography variant="subtitle2" component="span" sx={{ fontWeight: 700 }}>
                      {labels[i] || `Relay ${i}`}
                    </Typography>
                    {timer && (
                      <Chip
                        size="small"
                        label={countdownText(timer.releaseAt, nowMs)}
                        color={heldOpen ? 'default' : 'warning'}
                        sx={heldOpen ? { bgcolor: 'rgba(0,0,0,0.18)', color: 'inherit' } : undefined}
                      />
                    )}
                  </Stack>
                  <Typography variant="caption" sx={{ mt: 0.25, opacity: heldOpen ? 0.95 : 0.78 }}>
                    {statusText}
                  </Typography>
                </Button>
              );
            })}
          </Stack>
          <Typography variant="body2" color="text.secondary">
            Relay names are set in the <strong>Relay settings</strong> table below.
          </Typography>
        </Stack>
      </CardContent>
    </Card>
  );
}

/**
 * DoorKing32's note for a Tracker command relay (relay 1 commands Tracker 1, relays 11-18; relay 2 commands
 * Tracker 2, relays 3-10), plus the manual's (3.1.3): tones, postal switch and rotary dial 9 go on relay 0.
 *
 * @param range - `string` value.
 * @returns Computed result.
 */
const TRACKER_NOTE = (range: string) => `When Additional Relays Feature is selected, the relay time is 00 and cannot be changed. Times for Relays ${range} are set at the hardware. This relay is now a Tracker command relay, so its tone open numbers and entry code range are locked too; set them, and the postal switch and rotary dial 9, on relay 0.`;
const TRACKERS = [
  { key: 'tracker2', relay: 2, range: '3-10', label: 'Additional Relays For Tracker 2 (relays 3-10)' },
  { key: 'tracker1', relay: 1, range: '11-18', label: 'Additional Relays For Tracker 1 (relays 11-18)' },
] as const;

interface TrackerRelaysProps {
  prefs: GatePrefs;
  settings: GateSettings;
  gapi: GateApi;
  onReload: () => Promise<void>;
}

/**
 * The Additional Relays switches (shown when Tracker is on in Gate configuration). Turning one on sets its command
 * relay's strike time to 00 in the working copy, as DoorKing32 does; the switches themselves are saved for this page
 * only (DoorKing32 keeps them in ACCOUNT.DAT).
 *
 * @param props - Component props.
 * @param props.prefs - Gate-scoped preferences object.
 * @param props.settings - Settings map or configuration.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.onReload - Callback to reload the gate data.
 * @returns Rendered React element.
 */
function TrackerRelays({ prefs, settings, gapi, onReload }: TrackerRelaysProps) {
  const tracker = trackerOf(prefs);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  /**
   * Turning on remembers the strike time, then sets it to 00; turning off puts the remembered time back (as DoorKing32 does).
   *
   * @param key - Lookup key, API key, or setting key.
   * @param relay - `1 | 2` value.
   * @param on - `boolean` value.
   */
  async function toggle(key: 'tracker1' | 'tracker2', relay: 1 | 2, on: boolean) {
    setError('');
    setInfo('Saving…');
    const prevKey = `prevTime${relay}` as const;
    try {
      const time = settings.field(`relay${relay}Time`);
      const now = time ? settings.current(time) : '';
      const prev = on ? (now && now !== '0' ? now : prefs.tracker?.[prevKey]) : undefined;
      const want = on ? '0' : prefs.tracker?.[prevKey];
      if (time && want !== undefined && (want !== time.value || time.key in settings.edits)) {
        await gapi('PUT', '/settings', { [time.key]: want });
        settings.discard([time.key]);
        await settings.load();
      }
      await gapi('PUT', '/prefs', { tracker: { ...prefs.tracker, [key]: on, [prevKey]: prev } });
      setInfo(on ? `Saved. Relay ${relay} strike time is 00 in the working copy; Send to update the gate.`
        : want !== undefined ? `Saved. Relay ${relay} strike time is back to ${want} in the working copy; Send to update the gate.`
          : `Saved. Set relay ${relay}'s strike time below (its earlier time isn't known).`);
      await onReload();
    } catch (err) {
      setInfo('');
      setError(`Save failed: ${errorText(err)}`);
    }
  }
  return (
    <Card>
      <CardContent>
        <Stack spacing={1.5}>
          <Typography variant="h6" component="h2" sx={{ display: 'flex', alignItems: 'center' }}>
            Tracker expansion<HelpTip of="trackerExpansion" />
          </Typography>
          <Stack spacing={0.5}>
            {TRACKERS.map((option) => (
              <FormControlLabel
                key={option.key}
                sx={{ mr: 0 }}
                control={<Switch checked={tracker[option.key]} onChange={(_, checked) => toggle(option.key, option.relay, checked)} />}
                label={`${option.label}, commanded by relay ${option.relay}`}
              />
            ))}
          </Stack>
          <Typography variant="caption" color="text.secondary">
            Name the extra relays in the Relay settings table below. The switches are saved for this page only.
          </Typography>
          {info && <Typography variant="body2" color="text.secondary">{info}</Typography>}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </CardContent>
    </Card>
  );
}

interface RelaysPageProps extends Common {
  prefs: GatePrefs;
  liveRelays?: boolean; // the gate's connection type supports live relay status and control
  connType?: ConnType;
  systemFamily?: SystemFamily;
  capabilities?: Partial<GateCapabilities>;
  openableRelays?: number[];
  onOpenWebSerialRelays?: () => void;
}

/**
 * RelaysPage React component.
 *
 * @param props - Component props.
 * @param props.prefs - Gate-scoped preferences object.
 * @param [props.liveRelays] - Whether live relay control is available (no relay status is fetched when false).
 * @param [props.connType] - Gate connection type (used for connection-specific notes and Web Serial fallback).
 * @param [props.onOpenWebSerialRelays] - Opens the Local RS-232 Web Serial live relays modal.
 * @param props.common - Common.
 * @returns Rendered React element.
 */
export function RelaysPage({ prefs, liveRelays = true, connType, systemFamily, capabilities, openableRelays, onOpenWebSerialRelays, ...common }: RelaysPageProps) {
  const isAdmin = useIsAdmin();
  const readOnly = useReadOnly();
  const webSerial = isWebSerialSupported();
  const settings = useGateSettings(common.gapi);
  const caps = normalizeCapabilities(capabilities, systemFamily);
  const is1812 = caps.systemFamily === 'series1812';
  const tracker = trackerOf(prefs);
  const relays = openableRelaysOf(prefs, caps.systemFamily, openableRelays);
  const labels = Object.fromEntries(relays.map((i) => [i, (prefs.relayLabels && prefs.relayLabels[String(i)]) || `Relay ${i}`]));
  const lockedRelays = is1812
    ? {}
    : Object.fromEntries(TRACKERS.filter((option) => tracker[option.key]).map((option) => [option.relay, TRACKER_NOTE(option.range)]));
  return (
    <Stack spacing={3}>
      <Typography variant="h5" component="h1">Relays</Typography>
      {liveRelays ? (
        <LiveRelays
          gapi={common.gapi}
          labels={labels}
          relays={relays}
          commandRelays={Object.keys(lockedRelays).map(Number)}
          maxRelays={caps.maxRelays}
          systemFamily={caps.systemFamily}
          connType={connType}
          onOpenWebSerialRelays={onOpenWebSerialRelays}
        />
      ) : (
        <Alert severity="info">
          <Stack spacing={1.25}>
            <Typography variant="body2">{liveRelaysUnavailableNote(connType, caps.systemFamily)}</Typography>
            {!is1812 && isClientConnType(connType) && (
              isAdmin && webSerial && onOpenWebSerialRelays ? (
                <Box>
                  <Button
                    size="small"
                    variant="contained"
                    startIcon={<UsbIcon fontSize="small" />}
                    onClick={onOpenWebSerialRelays}
                  >
                    Connect via Local RS-232 (Web Serial)
                  </Button>
                </Box>
              ) : !webSerial ? (
                <Typography variant="caption" color="text.secondary">{LOCAL_SERIAL_UNSUPPORTED_NOTE}</Typography>
              ) : null
            )}
          </Stack>
        </Alert>
      )}
      {(() => {
        const editable = (
          <Stack spacing={3}>
            {!is1812 && tracker.enabled && <TrackerRelays prefs={prefs} settings={settings} gapi={common.gapi} onReload={common.onReload} />}
            <Card>
              <CardContent>
                <Stack spacing={2}>
                  <Typography variant="h6" component="h2">Relay settings</Typography>
                  <GateSettingsEditor settings={settings} view="relays" relayLabels={labels} lockedRelays={lockedRelays} relays={relays}
                    systemFamily={caps.systemFamily} capabilities={caps}
                    nameCell={is1812 ? undefined : (relay) => <RelayNameBox relay={relay} prefs={prefs} gapi={common.gapi} onSaved={common.onReload} />} {...common} />
                </Stack>
              </CardContent>
            </Card>
          </Stack>
        );
        return readOnly ? <fieldset disabled className="readonly-page">{editable}</fieldset> : editable;
      })()}
    </Stack>
  );
}

/**
 * Mobile Board Settings → Relays tab: clean tonal cards per relay with inline renaming, strike time, 1–9 tone
 * dropdowns, entry code range, postal switch, and rotary dial 9 (matching Android's BoardSettingsScreen → Relays).
 */
export function RelaySettingsPage({ prefs, systemFamily, capabilities, openableRelays, ...common }: RelaysPageProps) {
  const phone = usePhone();
  const settings = useGateSettings(common.gapi);
  const caps = normalizeCapabilities(capabilities, systemFamily);
  const is1812 = caps.systemFamily === 'series1812';
  const tracker = trackerOf(prefs);
  const relays = openableRelaysOf(prefs, caps.systemFamily, openableRelays);
  const labels = Object.fromEntries(relays.map((i) => [i, (prefs.relayLabels && prefs.relayLabels[String(i)]) || `Relay ${i}`]));
  const lockedRelays = is1812
    ? {}
    : Object.fromEntries(TRACKERS.filter((option) => tracker[option.key]).map((option) => [option.relay, TRACKER_NOTE(option.range)]));
  return (
    <Stack spacing={phone ? 1.25 : 3}>
      <Typography
        component="h1"
        sx={{
          display: 'flex',
          alignItems: 'center',
          fontSize: phone ? '1.375rem' : '1.5rem',
          fontWeight: phone ? 500 : 700,
        }}
      >
        Relays
      </Typography>
      {!is1812 && tracker.enabled && <TrackerRelays prefs={prefs} settings={settings} gapi={common.gapi} onReload={common.onReload} />}
      <GateSettingsEditor
        settings={settings}
        view="relays"
        relayLabels={labels}
        lockedRelays={lockedRelays}
        relays={relays}
        systemFamily={caps.systemFamily}
        capabilities={caps}
        nameCell={is1812 ? undefined : (relay) => (
          <RelayNameBox
            relay={relay}
            prefs={prefs}
            gapi={common.gapi}
            onSaved={common.onReload}
            fullWidth={phone}
            label={phone ? 'Relay name' : undefined}
          />
        )}
        {...common}
      />
    </Stack>
  );
}

interface LiveRelaysSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  gapi: GateApi;
  prefs: GatePrefs;
  isAdmin: boolean;
  systemFamily?: SystemFamily;
  capabilities?: Partial<GateCapabilities>;
  openableRelays?: number[];
  connType?: ConnType;
  onReload: () => Promise<void>;
}

/**
 * Mobile/PWA slide-up bottom Drawer for Live Relays, mirroring Android's `LiveRelaysSheetContent`:
 * drag handle pill, Live Relays header with Refresh and Close buttons, admin hold duration dropdown,
 * and borderless tonal cards per openable relay with inline renaming, status pills, Hold Open / Release,
 * and Cancel timer controls.
 */
export function LiveRelaysSheet({
  open,
  onOpenChange,
  gapi,
  prefs,
  isAdmin,
  systemFamily,
  capabilities,
  openableRelays: serverOpenableRelays,
  connType,
  onReload,
}: LiveRelaysSheetProps) {
  useBackLayer(open, () => onOpenChange(false));

  const caps = normalizeCapabilities(capabilities, systemFamily);
  const is1812 = caps.systemFamily === 'series1812';
  const manualOnly = is1812 && connType === 'network_tcp';
  const openableRelays = openableRelaysOf(prefs, caps.systemFamily, serverOpenableRelays);
  const labels = Object.fromEntries(openableRelays.map((i) => [i, (prefs.relayLabels && prefs.relayLabels[String(i)]) || `Relay ${i}`]));

  const { state, timers, holdMinutes, setHoldMinutes, nowMs, busy, info, error, setError, dialog, refresh, toggle, cancelTimer } =
    useLiveRelays(gapi, labels, open, caps.maxRelays, !manualOnly);

  const [editingRelay, setEditingRelay] = useState<number | null>(null);
  const [editingName, setEditingName] = useState('');
  const [savingName, setSavingName] = useState(false);

  useEffect(() => {
    if (!open) {
      setEditingRelay(null);
      setEditingName('');
    }
  }, [open]);

  const saveRelayName = async (relayNum: number) => {
    if (is1812) {
      const patch = build1812RelayNamePatch(relayNum, prefs.relayLabels?.[String(relayNum)], editingName);
      if (Object.keys(patch).length === 0) {
        setEditingRelay(null);
        return;
      }
      setSavingName(true);
      setError('');
      try {
        await gapi('PUT', '/settings', patch);
        await onReload();
        setEditingRelay(null);
      } catch (err) {
        setError(`Rename failed: ${errorText(err)}`);
      } finally {
        setSavingName(false);
      }
      return;
    }
    const next = editingName.trim() || `Relay ${relayNum}`;
    setSavingName(true);
    setError('');
    try {
      await gapi('PUT', '/prefs', { relayLabels: { [String(relayNum)]: next } });
      await onReload();
      setEditingRelay(null);
    } catch (err) {
      setError(`Rename failed: ${errorText(err)}`);
    } finally {
      setSavingName(false);
    }
  };

  return (
    <>
      {dialog}
      <Drawer
        anchor="bottom"
        open={open}
        onClose={() => onOpenChange(false)}
        slotProps={{
          paper: {
            sx: {
              maxHeight: '88dvh',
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
        <Stack sx={{ px: 2.5, py: 1.5, gap: 1.5 }}>
          <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: '1.15rem', lineHeight: 1.25, fontWeight: 600 }}>
                Live Relays
              </Typography>
              {info && (
                <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                  {info}
                </Typography>
              )}
            </Box>
            <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', flexShrink: 0 }}>
              <IconButton
                size="small"
                aria-label="Refresh live relays"
                disabled={busy}
                onClick={() => { void refresh(); }}
              >
                <RefreshIcon fontSize="small" />
              </IconButton>
              <IconButton
                size="small"
                aria-label="Close live relays"
                onClick={() => onOpenChange(false)}
              >
                <CloseIcon fontSize="small" />
              </IconButton>
            </Stack>
          </Stack>

          {manualOnly && <Alert severity="info">{SERIES1812_TCP_EMAIL_PAUSE_NOTE}</Alert>}
          {error && <Alert severity="error">{error}</Alert>}

          {isAdmin && (
            <FormControl size="small" fullWidth disabled={busy}>
              <InputLabel id="live-relays-sheet-hold-label">Hold duration</InputLabel>
              <Select
                labelId="live-relays-sheet-hold-label"
                label="Hold duration"
                value={holdMinutes}
                onChange={(event) => setHoldMinutes(String(event.target.value))}
              >
                {SHEET_HOLD_OPTIONS.map(([val, label]) => (
                  <MenuItem key={val} value={val}>{label}</MenuItem>
                ))}
              </Select>
            </FormControl>
          )}

          <Stack spacing={1.25}>
            {openableRelays.length === 0 && (
              <Typography variant="body2" color="text.secondary">
                No openable relays are configured for this gate.
              </Typography>
            )}
            {openableRelays.map((i) => {
              const code = state ? state[i] : null;
              const heldOpen = code === '1';
              const normal = code === '0';
              const timer = timers.find((entry) => entry.relay === i);
              const label = labels[i] || `Relay ${i}`;
              const isEditingThis = editingRelay === i;

              return (
                <Paper
                  key={i}
                  elevation={0}
                  sx={{
                    p: 2,
                    borderRadius: '16px',
                    bgcolor: 'var(--md-surface-high)',
                  }}
                >
                  <Stack spacing={1.25}>
                    <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                      <Stack spacing={0.75} sx={{ minWidth: 0, flex: 1 }}>
                        <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', minWidth: 0 }}>
                          <Typography variant="subtitle1" sx={{ fontWeight: 600 }} noWrap>
                            {label}
                          </Typography>
                          {isAdmin && !isEditingThis && (
                            <IconButton
                              size="small"
                              aria-label={`Rename ${label}`}
                              disabled={savingName}
                              onClick={() => {
                                setEditingRelay(i);
                                setEditingName(prefs.relayLabels?.[String(i)] || '');
                              }}
                              sx={{ p: 0.5, color: 'text.secondary' }}
                            >
                              <EditOutlinedIcon sx={{ fontSize: 16 }} />
                            </IconButton>
                          )}
                        </Stack>
                        <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                          <Chip
                            size="small"
                            label={heldOpen ? 'Held open' : normal ? 'Normal' : busy ? 'Checking…' : (is1812 && code === '2' ? 'Unknown (comm error)' : 'Unknown')}
                            color={heldOpen ? 'warning' : normal ? 'success' : 'default'}
                            sx={{ height: 24, fontSize: '0.72rem', fontWeight: 500 }}
                          />
                          {timer && (
                            <Chip
                              size="small"
                              color="primary"
                              label={autoReleasePillText(timer.releaseAt, nowMs)}
                              sx={{ height: 24, fontSize: '0.72rem', fontWeight: 500 }}
                            />
                          )}
                        </Stack>
                      </Stack>

                      {isAdmin && (
                        <Button
                          variant="contained"
                          color={heldOpen ? 'primary' : 'warning'}
                          disabled={busy || code === null || (is1812 && code === '2')}
                          startIcon={heldOpen ? <LockOutlinedIcon sx={{ fontSize: 16 }} /> : <LockOpenOutlinedIcon sx={{ fontSize: 16 }} />}
                          onClick={() => { void toggle(i); }}
                          sx={{
                            borderRadius: '999px',
                            px: 2,
                            minHeight: 38,
                            flexShrink: 0,
                            boxShadow: 'none',
                            textTransform: 'none',
                            fontWeight: 600,
                            '&:hover': { boxShadow: 'none' },
                          }}
                        >
                          {heldOpen ? 'Release' : 'Hold Open'}
                        </Button>
                      )}
                    </Stack>

                    {isEditingThis && (
                      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                        <TextField
                          size="small"
                          fullWidth
                          autoFocus
                          label="Relay name"
                          placeholder={`Relay ${i}`}
                          value={editingName}
                          disabled={savingName}
                          slotProps={{ htmlInput: { maxLength: relayNameMaxLength(caps.systemFamily), 'aria-label': `Relay ${i} name` } }}
                          onChange={(event) => setEditingName(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              void saveRelayName(i);
                            }
                          }}
                        />
                        <Button
                          size="small"
                          color="inherit"
                          disabled={savingName}
                          onClick={() => setEditingRelay(null)}
                        >
                          Cancel
                        </Button>
                        <Button
                          size="small"
                          variant="contained"
                          disabled={savingName}
                          onClick={() => { void saveRelayName(i); }}
                          sx={{ borderRadius: '999px', boxShadow: 'none', '&:hover': { boxShadow: 'none' } }}
                        >
                          {savingName ? 'Saving…' : 'Save'}
                        </Button>
                      </Stack>
                    )}

                    {timer?.lastError && (
                      <Typography variant="caption" color="error">
                        Auto-release retry failed: {timer.lastError}
                      </Typography>
                    )}

                    {isAdmin && timer && (
                      <Box>
                        <Button
                          size="small"
                          variant="text"
                          disabled={busy}
                          onClick={() => { void cancelTimer(i); }}
                          sx={{ px: 0.5, textTransform: 'none' }}
                        >
                          Cancel timer
                        </Button>
                      </Box>
                    )}
                  </Stack>
                </Paper>
              );
            })}
          </Stack>

          <Button
            variant="text"
            fullWidth
            onClick={() => onOpenChange(false)}
            sx={{ minHeight: 40, borderRadius: '999px', color: 'primary.main', fontWeight: 500 }}
          >
            Close
          </Button>
        </Stack>
      </Drawer>
    </>
  );
}

const FACTORY_DISPLAY_DEFAULTS: Record<string, string> = {
  displayLine1: 'this space is',
  displayLine2: 'for your user',
  displayLine3: 'programmable',
  displayLine4: 'message',
  displayLine5: 'use a-z to find name',
  displayLine6: 'or number-enter code',
  displayLine7: 'or push call-if busy',
  displayLine8: 'press # - try again.',
  systemInstruction: 'push a-z to find name or no. enter code or push call',
};

function isCustomizedDisplayField(field: { key: string; value: string }): boolean {
  const norm = field.value.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!norm) return false;
  const def = FACTORY_DISPLAY_DEFAULTS[field.key];
  return !def || norm !== def;
}

/**
 * Display: LCD message settings. The layout choice only picks which Display group is shown (the gate stores both;
 * the physical LCD panel reads whichever block matches its screen).
 *
 * @param common - `Common` value.
 * @returns Rendered React element.
 */
export function DisplayPage(common: Common) {
  const phone = usePhone();
  const readOnly = useReadOnly();
  const settings = useGateSettings(common.gapi);
  const [mode, setMode] = useState<'single' | '8line'>('single');
  const [initialized, setInitialized] = useState(false);

  // Auto-detect whichever layout (2-Line vs 8-Line) is customized away from DoorKing factory defaults, matching Android.
  useEffect(() => {
    if (initialized || !settings.fields.length) return;
    const twoLineFields = settings.fields.filter((f) => f.group === 'Display (single line)');
    const eightLineFields = settings.fields.filter((f) => f.group === 'Display (8 line)');
    const twoCustom = twoLineFields.filter(isCustomizedDisplayField).length;
    const eightCustom = eightLineFields.filter(isCustomizedDisplayField).length;
    if (twoCustom > 0 && eightCustom === 0) setMode('single');
    else if (eightCustom > 0 && twoCustom === 0) setMode('8line');
    else if (eightCustom > twoCustom) setMode('8line');
    else if (twoCustom > 0) setMode('single');
    else {
      const twoNonBlank = twoLineFields.filter((f) => f.value.trim()).length;
      const eightNonBlank = eightLineFields.filter((f) => f.value.trim()).length;
      setMode(twoNonBlank === 0 && eightNonBlank > 0 ? '8line' : 'single');
    }
    setInitialized(true);
  }, [initialized, settings.fields]);

  const choose = (displayMode: 'single' | '8line') => {
    setMode(displayMode);
    setInitialized(true);
  };

  return (
    <Stack spacing={phone ? 1.25 : 3}>
      <Typography
        component="h1"
        sx={{
          display: 'flex',
          alignItems: 'center',
          fontSize: phone ? '1.375rem' : '1.5rem',
          fontWeight: phone ? 500 : 700,
        }}
      >
        Display
      </Typography>
      <Card elevation={0} sx={{ border: 'none', borderRadius: '12px', bgcolor: 'var(--md-surface-low)' }}>
        <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
          <Stack spacing={1.25}>
            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>LCD Message Layout</Typography>
            <Box
              sx={{
                display: 'flex',
                gap: '4px',
                p: '4px',
                borderRadius: '999px',
                bgcolor: 'var(--md-surface-highest)',
              }}
            >
              {([['single', '2-Line'], ['8line', '8-Line']] as const).map(([val, label]) => {
                const selected = mode === val;
                return (
                  <ButtonBase
                    key={val}
                    type="button"
                    onClick={() => choose(val)}
                    aria-pressed={selected}
                    sx={{
                      flex: 1,
                      py: 1,
                      borderRadius: '999px',
                      fontSize: '0.875rem',
                      fontWeight: selected ? 600 : 500,
                      bgcolor: selected ? 'var(--md-primary-container)' : 'transparent',
                      color: selected ? 'var(--md-on-primary-container)' : 'text.secondary',
                      transition: 'background-color 140ms ease, color 140ms ease',
                    }}
                  >
                    {label}
                  </ButtonBase>
                );
              })}
            </Box>
            {!phone && (
              <Typography variant="body2" color="text.secondary">
                Switch between 2-Line (Single Line) and 8-Line display messages. Defaults to the layout currently populated on the gate.
              </Typography>
            )}
          </Stack>
        </CardContent>
      </Card>
      {readOnly
        ? (
          <fieldset disabled className="readonly-page">
            <GateSettingsEditor settings={settings} view="display" displayMode={mode} {...common} />
          </fieldset>
        )
        : <GateSettingsEditor settings={settings} view="display" displayMode={mode} {...common} />}
    </Stack>
  );
}
