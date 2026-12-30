import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BottomSheet,
  Button,
  IconButton,
  Select,
  SelectOption,
  Switch,
  TextField,
} from 'material/react';
import type {
  BoardRevision,
  ConnType,
  GateCapabilities,
  GatePrefs,
  Relay,
  RelayTimer,
  SystemFamily,
} from '../types.ts';
import { errorText, TRANSFER_TIMEOUT_MS, useIsAdmin, useReadOnly, type GateApi } from '../api.ts';
import { useBackLayer } from '../back.ts';
import { detectWebSurface, startWebTrace } from '../firebase.ts';
import { useConfirm } from '../Confirm.tsx';
import { trackerOf, trackerToggleBody } from '../format.ts';
import {
  isClientConnType,
  isSeries1812,
  liveRelaysUnavailableNote,
  LOCAL_SERIAL_UNSUPPORTED_NOTE,
} from '../lib/shared.ts';
import { isWebSerialSupported } from '../serial/web-serial-stream.ts';
import { GateSettingsEditor } from './GateSettingsEditor.tsx';
import { RelayNameBox } from './ServerPrefs.tsx';
import { HelpTip } from '../HelpTip.tsx';
import { usePhone } from '../phone.ts';
import {
  Alert,
  DisabledFieldset,
  FieldRow,
  ICON_SVG,
  Icon,
  Inline,
  InteractiveRow,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';
import { useGateSettings, type GateSettings } from './useGateSettings.ts';
import {
  build1812RelayNamePatch,
  relayNameMaxLength,
  SERIES1812_TCP_EMAIL_PAUSE_NOTE,
} from './relay-names-1812.ts';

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
  manualRelayRefreshOnly?: boolean;
  localRelays?: boolean;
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

const relayCodesMap = (list: Relay[], maxRelays: number) =>
  Object.fromEntries(
    Array.from({ length: maxRelays }, (_, i) => [
      i,
      list.find((relay) => relay.relay === i)?.code ?? '2',
    ]),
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
  const busyRef = useRef(false);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [dialog, confirm] = useConfirm();

  useEffect(() => {
    if (!active || !timers.length) return;
    const interval = setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(interval);
  }, [active, timers.length]);

  const refresh = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    setInfo('Asking the gate…');
    const trace = startWebTrace('relay_status_refresh');
    trace?.putAttribute('surface', detectWebSurface());
    try {
      const reply = await gapi<{ checkedAt: string; relays: Relay[]; timers?: RelayTimer[] }>(
        'GET',
        '/relays',
        undefined,
        { timeoutMs: TRANSFER_TIMEOUT_MS },
      );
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
      busyRef.current = false;
      setBusy(false);
    }
  }, [gapi, maxRelays]);

  useEffect(() => {
    if (active && autoRefresh) void refresh();
  }, [active, autoRefresh, refresh]);

  async function toggle(i: number) {
    if (!state || busyRef.current) return;
    const on = state[i] !== '1';
    const minutes = Number(holdMinutes);
    const bodyText = on
      ? minutes > 0
        ? `This holds ${labels[i] || `Relay ${i}`} open immediately and automatically releases it in ${minutes} minutes.`
        : 'This changes the gate immediately and holds it open until manually released.'
      : 'This releases the relay immediately.';
    if (
      !(await confirm({
        title: `${on ? 'HOLD OPEN' : 'Release'} ${labels[i] || `Relay ${i}`} now?`,
        action: on ? 'Hold open' : 'Release',
        color: on ? 'red' : 'blue',
        body: bodyText,
      }))
    )
      return;
    if (busyRef.current) return;
    busyRef.current = true;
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
      const payload: Record<string, unknown> = {
        [i]: on,
        ...(timed ? { holdMinutes: minutes } : {}),
      };
      const reply = await gapi<{ after: Relay[]; reply: string; timers?: RelayTimer[] }>(
        'PUT',
        '/relays',
        payload,
        { timeoutMs: TRANSFER_TIMEOUT_MS },
      );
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
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function cancelTimer(relayNum: number) {
    if (busyRef.current) return;
    busyRef.current = true;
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
      busyRef.current = false;
      setBusy(false);
    }
  }

  return {
    state,
    timers,
    holdMinutes,
    setHoldMinutes,
    nowMs,
    busy,
    info,
    error,
    setError,
    dialog,
    refresh,
    toggle,
    cancelTimer,
  };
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
function LiveRelays({
  gapi,
  labels,
  relays,
  commandRelays,
  maxRelays,
  systemFamily,
  manualRelayRefreshOnly,
  localRelays = true,
  onOpenWebSerialRelays,
}: LiveRelaysProps) {
  const isAdmin = useIsAdmin();
  const phone = usePhone();
  const webSerial = isWebSerialSupported();
  const is1812 = isSeries1812(systemFamily);
  const manualOnly = Boolean(manualRelayRefreshOnly);
  const {
    state,
    timers,
    holdMinutes,
    setHoldMinutes,
    nowMs,
    busy,
    info,
    error,
    dialog,
    refresh,
    toggle,
    cancelTimer,
  } = useLiveRelays(gapi, labels, true, maxRelays, !manualOnly);

  return (
    <Surface level={1} pad={20} radius="card">
      {dialog}
      <Stack gap={16}>
        <Typography
          variant="titleLarge"
          as="h2"
          style={{ display: 'flex', alignItems: 'center', fontWeight: 600, margin: 0 }}
        >
          <span>Live relay control</span>
          <HelpTip of="liveRelays" />
        </Typography>
        <Typography variant="bodyMedium" tone="muted">
          <strong>Changes the gate immediately.</strong> Tap a relay to hold it open (highlighted
          amber) or release it back to closed. Choose a hold duration to auto-release the gate
          automatically so it is never left open by mistake.
        </Typography>
        {manualOnly && <Alert severity="info">{SERIES1812_TCP_EMAIL_PAUSE_NOTE}</Alert>}
        <Inline gap={12} align="center" wrap>
          <Button
            variant="tonal"
            onClick={() => {
              void refresh();
            }}
            disabled={busy}
          >
            Refresh state
          </Button>
          <Select
            variant="filled"
            density={phone ? 'default' : 'compact'}
            value={holdMinutes}
            disabled={busy}
            ariaLabel="Hold open duration"
            onChange={(event) => setHoldMinutes(event.detail.value ?? '30')}
          >
            {HOLD_OPTIONS.map(([val, label]) => (
              <SelectOption key={val} value={val} label={label} />
            ))}
          </Select>
          {localRelays && isAdmin && webSerial && onOpenWebSerialRelays && (
            <Button
              variant="tonal"
              size="s"
              icon={ICON_SVG.usb}
              onClick={onOpenWebSerialRelays}
              title="Test relays on-site via USB-to-RS-232 (Web Serial)"
            >
              Local RS-232 (Web Serial)
            </Button>
          )}
          {info && (
            <Typography variant="bodyMedium" tone="muted">
              {info}
            </Typography>
          )}
        </Inline>
        {error && <Alert severity="error">{error}</Alert>}
        {timers.length > 0 && (
          <Alert severity="warning">
            <Stack gap={8}>
              {timers.map((timer) => (
                <Inline key={timer.relay} gap={12} align="center" wrap>
                  <Typography variant="bodyMedium" as="span">
                    <strong>{labels[timer.relay] || `Relay ${timer.relay}`}</strong> auto-releases
                    at {new Date(timer.releaseAt).toLocaleTimeString()} (
                    {countdownText(timer.releaseAt, nowMs)})
                    {timer.lastError ? ` — retry failed: ${timer.lastError}` : ''}
                  </Typography>
                  <Button
                    size="s"
                    variant="tonal"
                    disabled={busy || !isAdmin}
                    onClick={() => {
                      void cancelTimer(timer.relay);
                    }}
                  >
                    Cancel timer
                  </Button>
                </Inline>
              ))}
            </Stack>
          </Alert>
        )}
        <Inline gap={12} wrap>
          {relays.length === 0 && (
            <Typography variant="bodyMedium" tone="muted">
              No openable relays are configured for this gate.
            </Typography>
          )}
          {relays.map((i) => {
            const command = commandRelays.includes(i);
            const code = state && !command ? state[i] : null;
            const heldOpen = code === '1';
            const closed = code === '0';
            const timer = timers.find((entry) => entry.relay === i);
            const isDisabled = busy || !isAdmin || code === null || (is1812 && code === '2');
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
              <InteractiveRow
                key={i}
                disabled={isDisabled}
                title={
                  !isAdmin
                    ? 'Only a gate admin can control live relays'
                    : is1812 && code === '2'
                      ? 'Relay status unavailable (comm error); refresh to retry'
                      : !is1812 && command
                        ? `Tracker command relay: it commands relays ${i === 1 ? '11-18' : '3-10'}, so it can't be held open here`
                        : undefined
                }
                aria-pressed={code !== null ? heldOpen : undefined}
                onClick={() => {
                  void toggle(i);
                }}
                style={{
                  width: phone ? '100%' : 'auto',
                  minWidth: phone ? undefined : 210,
                  padding: '12px 16px',
                  borderRadius: 12,
                  display: 'inline-flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  textAlign: 'left',
                  gap: 4,
                  backgroundColor: heldOpen ? 'var(--mtrl-sys-color-warning)' : 'transparent',
                  color: heldOpen
                    ? 'var(--mtrl-sys-color-on-warning)'
                    : 'var(--mtrl-sys-color-on-surface)',
                  border: heldOpen
                    ? '1px solid transparent'
                    : '1px solid var(--mtrl-sys-color-outline-variant)',
                  opacity: isDisabled ? 0.55 : 1,
                  cursor: isDisabled ? 'default' : 'pointer',
                }}
              >
                <Inline as="span" gap={8} align="center" style={{ width: '100%' }}>
                  <Icon
                    name={heldOpen ? 'lockOpenOutlined' : 'lockOutlined'}
                    size={18}
                    style={
                      heldOpen ? undefined : { color: 'var(--mtrl-sys-color-on-surface-variant)' }
                    }
                  />
                  <Typography
                    variant="titleSmall"
                    as="span"
                    style={{ fontWeight: 700, color: 'inherit' }}
                  >
                    {labels[i] || `Relay ${i}`}
                  </Typography>
                  {timer && (
                    <StatusChip
                      size="sm"
                      tone={heldOpen ? 'neutral' : 'warning'}
                      label={countdownText(timer.releaseAt, nowMs)}
                      style={
                        heldOpen
                          ? { backgroundColor: 'rgba(0,0,0,0.18)', color: 'inherit' }
                          : undefined
                      }
                    />
                  )}
                </Inline>
                <Typography
                  variant="labelMedium"
                  as="span"
                  style={{ color: 'inherit', opacity: heldOpen ? 0.95 : 0.78 }}
                >
                  {statusText}
                </Typography>
              </InteractiveRow>
            );
          })}
        </Inline>
        <Typography variant="bodyMedium" tone="muted">
          Relay names are set in the <strong>Relay settings</strong> table below.
        </Typography>
      </Stack>
    </Surface>
  );
}

/**
 * DoorKing32's note for a Tracker command relay (relay 1 commands Tracker 1, relays 11-18; relay 2 commands
 * Tracker 2, relays 3-10), plus the manual's (3.1.3): tones, postal switch and rotary dial 9 go on relay 0.
 *
 * @param range - `string` value.
 * @returns Computed result.
 */
const TRACKER_NOTE = (range: string) =>
  `When Additional Relays Feature is selected, the relay time is 00 and cannot be changed. Times for Relays ${range} are set at the hardware. This relay is now a Tracker command relay, so its tone open numbers and entry code range are locked too; set them, and the postal switch and rotary dial 9, on relay 0.`;
const TRACKERS = [
  {
    key: 'tracker2',
    relay: 2,
    range: '3-10',
    label: 'Additional Relays For Tracker 2 (relays 3-10)',
  },
  {
    key: 'tracker1',
    relay: 1,
    range: '11-18',
    label: 'Additional Relays For Tracker 1 (relays 11-18)',
  },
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
  const pageDisabled = usePageDisabled();
  const tracker = trackerOf(prefs);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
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
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    setInfo('Saving…');
    const timeKey = `relay${relay}Time`;
    try {
      await gapi('PUT', '/prefs', { tracker: trackerToggleBody(tracker, key, on) });
      settings.discard([timeKey]);
      await settings.load();
      setInfo(
        on
          ? `Saved. Relay ${relay} strike time is 00 in the working copy; Send to update the gate.`
          : `Saved. The earlier strike time for relay ${relay} was restored in the working copy if one was saved; Send to update the gate.`,
      );
      await onReload();
    } catch (err) {
      setInfo('');
      setError(`Save failed: ${errorText(err)}`);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  const disabled = pageDisabled || busy;
  return (
    <Surface level={1} pad={20} radius="card">
      <Stack gap={12}>
        <Typography
          variant="titleLarge"
          as="h2"
          style={{ display: 'flex', alignItems: 'center', fontWeight: 600, margin: 0 }}
        >
          <span>Tracker expansion</span>
          <HelpTip of="trackerExpansion" />
        </Typography>
        <Stack gap={4}>
          {TRACKERS.map((option) => (
            <FieldRow
              key={option.key}
              disabled={disabled}
              control={
                <Switch
                  checked={tracker[option.key]}
                  disabled={disabled}
                  onChange={(event) => {
                    void toggle(option.key, option.relay, event.detail.checked);
                  }}
                />
              }
              label={`${option.label}, commanded by relay ${option.relay}`}
            />
          ))}
        </Stack>
        <Typography variant="labelMedium" tone="muted">
          Name the extra relays in the Relay settings table below. The switches are saved for this
          page only.
        </Typography>
        {info && (
          <Typography variant="bodyMedium" tone="muted">
            {info}
          </Typography>
        )}
        {error && <Alert severity="error">{error}</Alert>}
      </Stack>
    </Surface>
  );
}

interface RelaysPageProps extends Common {
  prefs: GatePrefs;
  liveRelays?: boolean; // the gate's connection type supports live relay status and control
  connType?: ConnType;
  capabilities: GateCapabilities;
  boardRevision?: BoardRevision | null;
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
export function RelaysPage({
  prefs,
  liveRelays = true,
  connType,
  capabilities,
  boardRevision,
  openableRelays,
  onOpenWebSerialRelays,
  ...common
}: RelaysPageProps) {
  const isAdmin = useIsAdmin();
  const readOnly = useReadOnly();
  const webSerial = isWebSerialSupported();
  const settings = useGateSettings(common.gapi);
  const caps = capabilities;
  const effectiveFamily = caps.systemFamily;
  const is1812 = effectiveFamily === 'series1812';
  const tracker = trackerOf(prefs);
  const relays = openableRelays ?? [];
  const labels = Object.fromEntries(
    relays.map((i) => [i, (prefs.relayLabels && prefs.relayLabels[String(i)]) || `Relay ${i}`]),
  );
  const lockedRelays = !caps.supportsTracker
    ? {}
    : Object.fromEntries(
        TRACKERS.filter((option) => tracker[option.key]).map((option) => [
          option.relay,
          TRACKER_NOTE(option.range),
        ]),
      );
  return (
    <Stack gap={24}>
      <Typography variant="headlineSmall" as="h1" style={{ fontWeight: 700, margin: 0 }}>
        Relays
      </Typography>
      {liveRelays ? (
        <LiveRelays
          gapi={common.gapi}
          labels={labels}
          relays={relays}
          commandRelays={Object.keys(lockedRelays).map(Number)}
          maxRelays={capabilities.maxRelays}
          systemFamily={effectiveFamily}
          manualRelayRefreshOnly={Boolean(caps.manualRelayRefreshOnly)}
          localRelays={caps.localRelays}
          onOpenWebSerialRelays={onOpenWebSerialRelays}
        />
      ) : (
        <Alert severity="info">
          <Stack gap={10}>
            <Typography variant="bodyMedium">
              {liveRelaysUnavailableNote(connType, effectiveFamily, caps, boardRevision)}
            </Typography>
            {caps.localRelays &&
              isClientConnType(connType) &&
              (isAdmin && webSerial && onOpenWebSerialRelays ? (
                <div>
                  <Button
                    size="s"
                    variant="filled"
                    icon={ICON_SVG.usb}
                    onClick={onOpenWebSerialRelays}
                  >
                    Connect via Local RS-232 (Web Serial)
                  </Button>
                </div>
              ) : !webSerial ? (
                <Typography variant="labelMedium" tone="muted">
                  {LOCAL_SERIAL_UNSUPPORTED_NOTE}
                </Typography>
              ) : null)}
          </Stack>
        </Alert>
      )}
      <DisabledFieldset disabled={readOnly}>
        <Stack gap={24}>
          {caps.supportsTracker && tracker.enabled && (
            <TrackerRelays
              prefs={prefs}
              settings={settings}
              gapi={common.gapi}
              onReload={common.onReload}
            />
          )}
          <Stack gap={16}>
            <Typography variant="titleLarge" as="h2" style={{ fontWeight: 600, margin: 0 }}>
              Relay settings
            </Typography>
            <GateSettingsEditor
              settings={settings}
              view="relays"
              relayLabels={labels}
              lockedRelays={lockedRelays}
              relays={relays}
              capabilities={caps}
              nameCell={
                is1812
                  ? undefined
                  : (relay) => (
                      <RelayNameBox
                        relay={relay}
                        prefs={prefs}
                        gapi={common.gapi}
                        onSaved={common.onReload}
                      />
                    )
              }
              {...common}
            />
          </Stack>
        </Stack>
      </DisabledFieldset>
    </Stack>
  );
}

/**
 * Mobile Board Settings → Relays tab: clean tonal cards per relay with inline renaming, strike time, 1–9 tone
 * dropdowns, entry code range, postal switch, and rotary dial 9 (matching Android's BoardSettingsScreen → Relays).
 */
export function RelaySettingsPage({
  prefs,
  capabilities,
  openableRelays,
  ...common
}: RelaysPageProps) {
  const phone = usePhone();
  const settings = useGateSettings(common.gapi);
  const caps = capabilities;
  const effectiveFamily = caps.systemFamily;
  const is1812 = effectiveFamily === 'series1812';
  const tracker = trackerOf(prefs);
  const relays = openableRelays ?? [];
  const labels = Object.fromEntries(
    relays.map((i) => [i, (prefs.relayLabels && prefs.relayLabels[String(i)]) || `Relay ${i}`]),
  );
  const lockedRelays = !caps.supportsTracker
    ? {}
    : Object.fromEntries(
        TRACKERS.filter((option) => tracker[option.key]).map((option) => [
          option.relay,
          TRACKER_NOTE(option.range),
        ]),
      );
  return (
    <Stack gap={phone ? 10 : 24}>
      <Typography
        as="h1"
        variant={phone ? 'titleLarge' : 'headlineSmall'}
        style={{
          display: 'flex',
          alignItems: 'center',
          fontWeight: phone ? 500 : 700,
          margin: 0,
        }}
      >
        Relays
      </Typography>
      {caps.supportsTracker && tracker.enabled && (
        <TrackerRelays
          prefs={prefs}
          settings={settings}
          gapi={common.gapi}
          onReload={common.onReload}
        />
      )}
      <GateSettingsEditor
        settings={settings}
        view="relays"
        relayLabels={labels}
        lockedRelays={lockedRelays}
        relays={relays}
        capabilities={caps}
        nameCell={
          is1812
            ? undefined
            : (relay) => (
                <RelayNameBox
                  relay={relay}
                  prefs={prefs}
                  gapi={common.gapi}
                  onSaved={common.onReload}
                  fullWidth={phone}
                  label={phone ? 'Relay name' : undefined}
                />
              )
        }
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
  capabilities: GateCapabilities;
  openableRelays?: number[];
  onReload: () => Promise<void>;
}

/**
 * Mobile/PWA modal BottomSheet for Live Relays, mirroring Android's `LiveRelaysSheetContent`:
 * Live Relays header with Refresh and Close buttons, admin hold duration dropdown,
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
  onReload,
}: LiveRelaysSheetProps) {
  useBackLayer(open, () => onOpenChange(false));

  const caps = capabilities;
  const effectiveFamily = systemFamily ?? caps.systemFamily;
  const is1812 = effectiveFamily === 'series1812';
  const manualOnly = Boolean(caps.manualRelayRefreshOnly);
  const openableRelays = serverOpenableRelays ?? [];
  const labels = Object.fromEntries(
    openableRelays.map((i) => [
      i,
      (prefs.relayLabels && prefs.relayLabels[String(i)]) || `Relay ${i}`,
    ]),
  );

  const {
    state,
    timers,
    holdMinutes,
    setHoldMinutes,
    nowMs,
    busy,
    info,
    error,
    setError,
    dialog,
    refresh,
    toggle,
    cancelTimer,
  } = useLiveRelays(gapi, labels, open, capabilities.maxRelays, !manualOnly);

  const [editingRelay, setEditingRelay] = useState<number | null>(null);
  const [editingName, setEditingName] = useState('');
  const [savingName, setSavingName] = useState(false);
  const renameInputRef = useRef<HTMLElement | null>(null);
  const renameButtonRefs = useRef<Map<number, HTMLElement>>(new Map());
  const prevEditingRelayRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      setEditingRelay(null);
      setEditingName('');
    }
  }, [open]);

  useEffect(() => {
    const prev = prevEditingRelayRef.current;
    prevEditingRelayRef.current = editingRelay;
    if (editingRelay !== null) {
      const frame = requestAnimationFrame(() => renameInputRef.current?.focus());
      return () => cancelAnimationFrame(frame);
    }
    if (prev !== null && open) {
      const frame = requestAnimationFrame(() => renameButtonRefs.current.get(prev)?.focus());
      return () => cancelAnimationFrame(frame);
    }
    return undefined;
  }, [editingRelay, open]);

  const saveRelayName = async (relayNum: number) => {
    if (is1812) {
      const patch = build1812RelayNamePatch(
        relayNum,
        prefs.relayLabels?.[String(relayNum)],
        editingName,
      );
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
      <BottomSheet
        modal
        expanded={open}
        open={open}
        headline="Live Relays"
        aria-label="Live Relays"
        onClose={() => onOpenChange(false)}
      >
        <Stack gap={12} style={{ padding: '4px 0 env(safe-area-inset-bottom)' }}>
          <Inline align="center" justify="space-between" gap={8}>
            <div style={{ minWidth: 0 }}>
              {info && (
                <Typography variant="labelMedium" tone="muted" noWrap style={{ display: 'block' }}>
                  {info}
                </Typography>
              )}
            </div>
            <Inline gap={4} align="center" style={{ flexShrink: 0 }}>
              <IconButton
                variant="standard"
                size="s"
                icon={ICON_SVG.refresh}
                aria-label="Refresh live relays"
                disabled={busy}
                onClick={() => {
                  void refresh();
                }}
              />
              <IconButton
                variant="standard"
                size="s"
                icon={ICON_SVG.close}
                aria-label="Close live relays"
                onClick={() => onOpenChange(false)}
              />
            </Inline>
          </Inline>

          {manualOnly && <Alert severity="info">{SERIES1812_TCP_EMAIL_PAUSE_NOTE}</Alert>}
          {error && <Alert severity="error">{error}</Alert>}

          {isAdmin && (
            <Select
              variant="filled"
              label="Hold duration"
              value={holdMinutes}
              disabled={busy}
              ariaLabel="Hold duration"
              style={{ width: '100%' }}
              onChange={(event) => setHoldMinutes(event.detail.value ?? '30')}
            >
              {SHEET_HOLD_OPTIONS.map(([val, label]) => (
                <SelectOption key={val} value={val} label={label} />
              ))}
            </Select>
          )}

          <Stack gap={10}>
            {openableRelays.length === 0 && (
              <Typography variant="bodyMedium" tone="muted">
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
                <Surface key={i} level={1} pad={16} radius="lg">
                  <Stack gap={10}>
                    <Inline gap={12} align="center" justify="space-between">
                      <Stack gap={6} style={{ minWidth: 0, flex: 1 }}>
                        <Inline gap={4} align="center" style={{ minWidth: 0 }}>
                          <Typography variant="titleMedium" noWrap style={{ fontWeight: 600 }}>
                            {label}
                          </Typography>
                          {isAdmin && !isEditingThis && (
                            <IconButton
                              ref={(el) => {
                                if (el) {
                                  renameButtonRefs.current.set(i, el);
                                  return;
                                }
                                renameButtonRefs.current.delete(i);
                              }}
                              variant="standard"
                              size="xs"
                              icon={ICON_SVG.editOutlined}
                              aria-label={`Rename ${label}`}
                              disabled={savingName}
                              onClick={() => {
                                setEditingRelay(i);
                                setEditingName(prefs.relayLabels?.[String(i)] || '');
                              }}
                            />
                          )}
                        </Inline>
                        <Inline gap={6} align="center" wrap>
                          <StatusChip
                            size="sm"
                            label={
                              heldOpen
                                ? 'Held open'
                                : normal
                                  ? 'Normal'
                                  : busy
                                    ? 'Checking…'
                                    : is1812 && code === '2'
                                      ? 'Unknown (comm error)'
                                      : 'Unknown'
                            }
                            tone={heldOpen ? 'warning' : normal ? 'success' : 'neutral'}
                          />
                          {timer && (
                            <StatusChip
                              size="sm"
                              tone="primary"
                              label={autoReleasePillText(timer.releaseAt, nowMs)}
                            />
                          )}
                        </Inline>
                      </Stack>

                      {isAdmin && (
                        <Button
                          variant="filled"
                          className={heldOpen ? undefined : 'dk-tone-warning'}
                          disabled={busy || code === null || (is1812 && code === '2')}
                          onClick={() => {
                            void toggle(i);
                          }}
                          style={{ flexShrink: 0 }}
                        >
                          <Inline gap={6} align="center" as="span">
                            <Icon name={heldOpen ? 'lockOutlined' : 'lockOpenOutlined'} size={16} />
                            <span>{heldOpen ? 'Release' : 'Hold Open'}</span>
                          </Inline>
                        </Button>
                      )}
                    </Inline>

                    {isEditingThis && (
                      <Inline gap={8} align="center">
                        <TextField
                          ref={(el) => {
                            renameInputRef.current = el;
                          }}
                          variant="filled"
                          label="Relay name"
                          placeholder={`Relay ${i}`}
                          value={editingName}
                          disabled={savingName || undefined}
                          maxlength={relayNameMaxLength(effectiveFamily)}
                          ariaLabel={`Relay ${i} name`}
                          style={{ flex: 1, minWidth: 0 }}
                          onInput={(event) => setEditingName(event.detail.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              void saveRelayName(i);
                            }
                          }}
                        />
                        <Button
                          size="s"
                          variant="text"
                          disabled={savingName}
                          onClick={() => setEditingRelay(null)}
                        >
                          Cancel
                        </Button>
                        <Button
                          size="s"
                          variant="filled"
                          loading={savingName}
                          disabled={savingName}
                          onClick={() => {
                            void saveRelayName(i);
                          }}
                        >
                          {savingName ? 'Saving…' : 'Save'}
                        </Button>
                      </Inline>
                    )}

                    {timer?.lastError && (
                      <Typography variant="labelMedium" tone="error">
                        Auto-release retry failed: {timer.lastError}
                      </Typography>
                    )}

                    {isAdmin && timer && (
                      <div>
                        <Button
                          size="s"
                          variant="text"
                          disabled={busy}
                          onClick={() => {
                            void cancelTimer(i);
                          }}
                        >
                          Cancel timer
                        </Button>
                      </div>
                    )}
                  </Stack>
                </Surface>
              );
            })}
          </Stack>

          <Button variant="text" className="dk-btn-full" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </Stack>
      </BottomSheet>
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
export function DisplayPage(common: Common & { capabilities: GateCapabilities }) {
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
    const twoNonBlank = twoLineFields.filter((f) => f.value.trim()).length;
    const eightNonBlank = eightLineFields.filter((f) => f.value.trim()).length;
    const detected: 'single' | '8line' =
      twoCustom > 0 && eightCustom === 0
        ? 'single'
        : eightCustom > 0 && twoCustom === 0
          ? '8line'
          : eightCustom > twoCustom
            ? '8line'
            : twoCustom > 0
              ? 'single'
              : twoNonBlank === 0 && eightNonBlank > 0
                ? '8line'
                : 'single';
    setMode(detected);
    setInitialized(true);
  }, [initialized, settings.fields]);

  const choose = (displayMode: 'single' | '8line') => {
    setMode(displayMode);
    setInitialized(true);
  };

  return (
    <Stack gap={phone ? 10 : 24}>
      <Typography
        as="h1"
        variant={phone ? 'titleLarge' : 'headlineSmall'}
        style={{
          display: 'flex',
          alignItems: 'center',
          fontWeight: phone ? 500 : 700,
          margin: 0,
        }}
      >
        Display
      </Typography>
      <Surface level={1} pad={16} radius="card">
        <Stack gap={10}>
          <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
            LCD Message Layout
          </Typography>
          <div
            style={{
              display: 'flex',
              gap: 4,
              padding: 4,
              borderRadius: 9999,
              backgroundColor: 'var(--mtrl-sys-color-surface-container-highest)',
            }}
          >
            {(
              [
                ['single', '2-Line'],
                ['8line', '8-Line'],
              ] as const
            ).map(([val, label]) => {
              const selected = mode === val;
              return (
                <InteractiveRow
                  key={val}
                  onClick={() => choose(val)}
                  aria-pressed={selected}
                  style={{
                    flex: 1,
                    width: 'auto',
                    justifyContent: 'center',
                    padding: '8px 12px',
                    borderRadius: 9999,
                    fontSize: '0.875rem',
                    fontWeight: selected ? 600 : 500,
                    backgroundColor: selected
                      ? 'var(--mtrl-sys-color-primary-container)'
                      : 'transparent',
                    color: selected
                      ? 'var(--mtrl-sys-color-on-primary-container)'
                      : 'var(--mtrl-sys-color-on-surface-variant)',
                    transition: 'background-color 140ms ease, color 140ms ease',
                  }}
                >
                  <span>{label}</span>
                </InteractiveRow>
              );
            })}
          </div>
          {!phone && (
            <Typography variant="bodyMedium" tone="muted">
              Switch between 2-Line (Single Line) and 8-Line display messages. Defaults to the
              layout currently populated on the gate.
            </Typography>
          )}
        </Stack>
      </Surface>
      <DisabledFieldset disabled={readOnly}>
        <GateSettingsEditor settings={settings} view="display" displayMode={mode} {...common} />
      </DisabledFieldset>
    </Stack>
  );
}
