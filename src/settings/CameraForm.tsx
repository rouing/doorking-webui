import { useEffect, useRef, useState } from 'react';
import { Button, IconButton, Switch, TextField } from 'material/react';
import type { CameraSettings, GatePrefs } from '../types.ts';
import { errorText, gateUrl, TRANSFER_TIMEOUT_MS, type GateApi } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { relayLabel } from '../format.ts';
import { Choice, Field } from '../panes/fields.tsx';
import { MobileFilterChip } from '../panes/MobilePrimitives.tsx';
import { usePhone } from '../phone.ts';
import {
  Alert,
  FieldRow,
  ICON_SVG,
  Inline,
  NativeField,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';

interface LiveFrame {
  channel: number;
  name?: string;
  file?: string;
  error?: string;
}

const nums = (list: number[]): string[] => list.map(String);

// Sorted, deduplicated relay list (empty array means all relays).
const normalizeRelays = (relays: number[] | undefined): number[] =>
  relays ? [...new Set(relays)].sort((a, b) => a - b) : [];

interface CameraFormProps {
  settings: CameraSettings | null;
  prefs?: GatePrefs;
  phone: string;
  gapi: GateApi;
  openableRelays?: number[];
  onSaved: () => Promise<void>;
}

/**
 * Gate cameras: a Dahua/Amcrest recorder reached through Dahua's P2P cloud. The password is never sent back;
 * leaving it blank keeps the saved one.
 */
interface CameraFormValues {
  serial: string;
  username: string;
  password: string;
  clockOffset: string;
  mode: CameraSettings['mode'];
  frames: string;
  framesAfter: string;
  clipTries: string;
  events: CameraSettings['events'];
  backfillHours: string;
  keepDays: string;
  enabled: boolean;
}

const formFromSettings = (saved: CameraSettings | null): CameraFormValues => ({
  serial: saved?.serial || '',
  username: saved?.username || '',
  password: '',
  clockOffset: String(saved?.clockOffset ?? 0),
  mode: saved?.mode || 'snapshots',
  frames: String(saved?.frames ?? 3),
  framesAfter: String(saved?.framesAfter ?? 0),
  clipTries: String(saved?.clipTries ?? 2),
  events: saved?.events || 'access',
  backfillHours: String(saved?.backfillHours ?? 24),
  keepDays: String(saved?.keepDays ?? 0),
  enabled: saved ? saved.enabled !== false : true,
});

const channelsFromSettings = (saved: CameraSettings | null, nextId?: () => number) =>
  (saved?.channels || []).map((channel, i) => ({
    id: nextId ? nextId() : i + 1,
    channel: String(channel.channel),
    name: channel.name || '',
    relays: normalizeRelays(channel.relays),
  }));

const CAMERA_INT_KEYS = [
  'clockOffset',
  'frames',
  'framesAfter',
  'clipTries',
  'backfillHours',
  'keepDays',
] as const;

export function buildCameraSettingsPayload(
  form: CameraFormValues,
  channels: { channel: string; name: string; relays: number[] }[],
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    serial: form.serial,
    username: form.username,
    password: form.password,
    mode: form.mode,
    events: form.events,
    enabled: form.enabled,
  };
  for (const key of CAMERA_INT_KEYS) {
    const trimmed = form[key].trim();
    if (trimmed !== '') payload[key] = Number(trimmed);
  }
  payload.channels = channels
    .filter((channel) => channel.channel.trim() !== '')
    .map((channel) => ({
      channel: Number(channel.channel.trim()),
      name: channel.name,
      relays: channel.relays,
    }));
  return payload;
}

const channelsSignature = (list: { channel: string; name: string; relays: number[] }[]) =>
  JSON.stringify(list.map((c) => [c.channel, c.name, c.relays]));

export function CameraForm({
  settings,
  prefs,
  phone,
  gapi,
  openableRelays: serverOpenableRelays,
  onSaved,
}: CameraFormProps) {
  const isPhone = usePhone();
  const pageDisabled = usePageDisabled();
  const openableRelays = serverOpenableRelays ?? [];
  const nextRowId = useRef((settings?.channels?.length || 0) + 1);
  const [form, setForm] = useState(() => formFromSettings(settings));
  const [channels, setChannels] = useState(() => channelsFromSettings(settings));
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [live, setLive] = useState<{ frames: LiveFrame[]; stamp: number } | null>(null);
  const [testing, setTesting] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [dialog, confirm] = useConfirm();
  const prevSettings = useRef<CameraSettings | null>(settings);
  const settingsJson = JSON.stringify(settings);
  const prevSettingsJson = useRef(settingsJson);

  useEffect(() => {
    if (prevSettingsJson.current === settingsJson) return;
    prevSettingsJson.current = settingsJson;
    const prevForm = formFromSettings(prevSettings.current);
    const nextForm = formFromSettings(settings);
    const prevChannelsSig = channelsSignature(channelsFromSettings(prevSettings.current));
    prevSettings.current = settings;
    setForm((cur) => {
      const merged = { ...cur };
      for (const key of Object.keys(nextForm) as (keyof typeof nextForm)[]) {
        if (key === 'password') continue;
        if (cur[key] === prevForm[key]) {
          (merged as Record<string, string | boolean>)[key] = nextForm[key];
        }
      }
      return merged;
    });
    setChannels((cur) =>
      channelsSignature(cur) === prevChannelsSig
        ? channelsFromSettings(settings, () => nextRowId.current++)
        : cur,
    );
  }, [settingsJson, settings]);

  const set = (key: keyof typeof form, value: string | boolean) =>
    setForm((prev) => ({ ...prev, [key]: value }));
  const video = form.mode === 'video';
  const isDirty =
    form.password !== '' ||
    JSON.stringify(buildCameraSettingsPayload(form, channels)) !==
      JSON.stringify(
        buildCameraSettingsPayload(formFromSettings(settings), channelsFromSettings(settings)),
      );
  const frameChoices = (presets: number[], current: string): string[] => {
    const out = new Set(presets.map(String));
    const trimmed = current.trim();
    if (trimmed !== '') out.add(trimmed);
    return [...out].sort((a, b) => Number(a) - Number(b));
  };

  const addChannel = () => {
    setChannels((prev) => {
      const used = prev
        .map((entry) => Number.parseInt(entry.channel.trim(), 10))
        .filter((n) => Number.isInteger(n) && n > 0);
      const nextNum = used.length ? Math.max(...used) + 1 : 1;
      return [...prev, { id: nextRowId.current++, channel: String(nextNum), name: '', relays: [] }];
    });
  };

  const removeChannel = (index: number) => {
    setChannels((prev) => prev.filter((_, j) => j !== index));
  };

  const toggleChannelRelay = (index: number, relay: number) => {
    setChannels((prev) =>
      prev.map((entry, j) => {
        if (j !== index) return entry;
        const next = entry.relays.includes(relay)
          ? entry.relays.filter((item) => item !== relay)
          : normalizeRelays([...entry.relays, relay]);
        return { ...entry, relays: next };
      }),
    );
  };

  const clearChannelRelays = (index: number) => {
    setChannels((prev) => prev.map((entry, j) => (j === index ? { ...entry, relays: [] } : entry)));
  };

  const run = async (fn: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setInfo('');
      setError(errorText(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const save = () =>
    run(async () => {
      const keep = Number(form.keepDays);
      if (
        keep &&
        keep !== (settings?.keepDays || 0) &&
        !(await confirm({
          title: `Keep pictures for ${keep} days?`,
          action: 'Save',
          color: 'red',
          body: `Pictures and videos older than ${keep} days are deleted now, and each day from then on. This cannot be undone.`,
        }))
      )
        return;
      setInfo('Saving…');
      try {
        await gapi('PUT', '/cameras', buildCameraSettingsPayload(form, channels));
      } catch (err) {
        setInfo('');
        setError(`Save failed: ${errorText(err)}`);
        return;
      }
      set('password', '');
      setInfo('Saved. Use Test to check the login and channels.');
      await onSaved();
    });
  const test = () =>
    run(async () => {
      setInfo('Connecting to the recorder… (up to a minute)');
      setTesting(true);
      try {
        const reply = await gapi<{ channels: LiveFrame[] }>(
          'POST',
          '/cameras/test',
          {},
          { timeoutMs: TRANSFER_TIMEOUT_MS },
        );
        setLive({ frames: reply.channels, stamp: Date.now() });
        setInfo(
          `Live pictures from ${reply.channels.filter((channel) => channel.file).length} of ${reply.channels.length} channels.`,
        );
      } catch (err) {
        setInfo('');
        setError(`Test failed: ${errorText(err)}`);
      }
      setTesting(false);
    });
  const remove = () =>
    run(async () => {
      if (
        !(await confirm({
          title: 'Remove the camera settings for this gate?',
          body: 'Saved snapshots are kept.',
          action: 'Remove',
          color: 'red',
        }))
      )
        return;
      await gapi('DELETE', '/cameras');
      setForm(formFromSettings(null));
      setChannels([]);
      setLive(null);
      setInfo('Removed.');
      await onSaved();
    });
  const deleteSnaps = () =>
    run(async () => {
      if (
        !(await confirm({
          title: 'Delete all saved camera pictures for this gate?',
          action: 'Delete all',
          color: 'red',
          body: 'This cannot be undone. Transactions still in the look-back period get new pictures on the next snapshot run.',
        }))
      )
        return;
      try {
        const reply = await gapi<{ files: number; minutes: number }>('DELETE', '/snapshots');
        setLive(null);
        setInfo(`Deleted ${reply.files} pictures (${reply.minutes} minutes).`);
        await onSaved();
      } catch (err) {
        setInfo('');
        setError(`Delete failed: ${errorText(err)}`);
      }
    });

  return (
    <Stack gap={16}>
      {dialog}
      <Typography variant="bodyMedium" tone="muted">
        A Dahua/Amcrest recorder reached through Dahua&apos;s P2P cloud (as DMSS/SmartPSS do). After
        each transactions pull, including scheduled pulls, frames (or a 2-minute video) from each
        channel for every new transaction&apos;s minute are saved and shown on the Transactions
        page. Stored on this server and{' '}
        <strong>shared by every account that manages this gate</strong>; the password is encrypted
        in the server database.
      </Typography>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
          gap: 16,
        }}
      >
        <Field label="Recorder serial" help="cameraSerial">
          <TextField
            variant="filled"
            density={isPhone ? 'default' : 'compact'}
            autocomplete="off"
            disabled={pageDisabled}
            value={form.serial}
            aria-label="Recorder serial"
            onInput={(event) => set('serial', event.detail.value)}
          />
        </Field>
        <Field label="Username">
          <TextField
            variant="filled"
            density={isPhone ? 'default' : 'compact'}
            autocomplete="off"
            disabled={pageDisabled}
            value={form.username}
            aria-label="Recorder username"
            onInput={(event) => set('username', event.detail.value)}
          />
        </Field>
        <Field label="Password">
          <NativeField
            type="password"
            fullWidth
            autoComplete="new-password"
            disabled={pageDisabled}
            value={form.password}
            placeholder={settings ? 'saved (leave blank to keep)' : ''}
            aria-label="Recorder password"
            onChange={(event) => set('password', event.target.value)}
          />
        </Field>
        <Field label="Clock offset (seconds)" help="clockOffset">
          <NativeField
            type="number"
            fullWidth
            step={1}
            disabled={pageDisabled}
            value={form.clockOffset}
            aria-label="Clock offset (seconds)"
            onChange={(event) => set('clockOffset', event.target.value)}
          />
        </Field>
        <Field label="Save" help="cameraMode">
          <Choice
            value={form.mode}
            ariaLabel="Camera save mode"
            onChange={(value) => set('mode', value)}
            options={[
              ['snapshots', 'Snapshots (pictures)'],
              ['video', '2-minute video clips'],
            ]}
          />
        </Field>
        <Field label="Frames per transaction" help="cameraFrames">
          <Choice
            value={form.frames}
            ariaLabel="Frames per transaction"
            onChange={(value) => set('frames', value)}
            options={frameChoices([1, 2, 3, 4, 5, 6], form.frames)}
            disabled={video}
          />
        </Field>
        <Field label="Frames after the minute" help="cameraFramesAfter">
          <Choice
            value={form.framesAfter}
            ariaLabel="Frames after the minute"
            onChange={(value) => set('framesAfter', value)}
            options={frameChoices([0, 1, 2, 3, 4, 5, 6], form.framesAfter)}
            disabled={video}
          />
        </Field>
        <Field label="Video tries">
          <Choice
            value={form.clipTries}
            ariaLabel="Video tries"
            onChange={(value) => set('clipTries', value)}
            options={nums([1, 2, 3, 4, 5])}
            disabled={!video}
          />
        </Field>
        <Field label="Transactions" help="cameraEvents">
          <Choice
            value={form.events}
            ariaLabel="Transactions to capture"
            onChange={(value) => set('events', value)}
            options={[
              ['access', 'Admitted and denied entries'],
              ['all', 'All'],
            ]}
          />
        </Field>
        <Field label="Keep pictures" help="cameraKeep">
          <Choice
            value={form.keepDays}
            ariaLabel="Keep pictures"
            onChange={(value) => set('keepDays', value)}
            options={[
              ['15', '15 days'],
              ['30', '30 days'],
              ['60', '60 days'],
              ['90', '90 days'],
              ['0', 'Forever'],
            ]}
          />
        </Field>
        <Field label="Look back (hours)" help="cameraLookBack">
          <NativeField
            type="number"
            fullWidth
            min={0}
            max={720}
            step={1}
            disabled={pageDisabled}
            value={form.backfillHours}
            aria-label="Look back (hours)"
            onChange={(event) => set('backfillHours', event.target.value)}
          />
        </Field>
      </div>
      <Stack gap={8} style={{ width: '100%', maxWidth: 640 }}>
        <Inline gap={8} align="center" justify="space-between" wrap>
          <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
            Channels{channels.length > 0 ? ` (${channels.length})` : ''}
          </Typography>
          <Button
            size="s"
            variant="tonal"
            icon={ICON_SVG.add}
            disabled={pageDisabled}
            onClick={addChannel}
          >
            Add channel
          </Button>
        </Inline>
        {channels.length === 0 ? (
          <Typography variant="bodyMedium" tone="muted">
            No channels configured yet. Click <strong>Add channel</strong> to add a camera channel.
          </Typography>
        ) : (
          channels.map((channel, i) => {
            const active = Boolean(channel.channel.trim());
            return (
              <Surface
                key={channel.id}
                level={2}
                radius="md"
                pad="8px 12px"
                style={{ width: '100%', boxSizing: 'border-box' }}
              >
                <Stack gap={8}>
                  <Inline gap={8} align="center" style={{ width: '100%' }}>
                    <TextField
                      variant="filled"
                      density={isPhone ? 'default' : 'compact'}
                      placeholder="#"
                      disabled={pageDisabled}
                      value={channel.channel}
                      inputmode="numeric"
                      aria-label={`Channel row ${i + 1} number`}
                      style={{ width: '9ch', flexShrink: 0 }}
                      onInput={(event) =>
                        setChannels((prev) =>
                          prev.map((entry, j) =>
                            j === i ? { ...entry, channel: event.detail.value } : entry,
                          ),
                        )
                      }
                    />
                    <TextField
                      variant="filled"
                      density={isPhone ? 'default' : 'compact'}
                      placeholder="Channel name"
                      disabled={pageDisabled}
                      value={channel.name}
                      maxlength={40}
                      aria-label={`Channel row ${i + 1} name`}
                      style={{ flex: '1 1 auto', minWidth: 0 }}
                      onInput={(event) =>
                        setChannels((prev) =>
                          prev.map((entry, j) =>
                            j === i ? { ...entry, name: event.detail.value } : entry,
                          ),
                        )
                      }
                    />
                    {!isPhone && (
                      <StatusChip
                        size="sm"
                        tone={active ? 'success' : 'neutral'}
                        label={active ? 'Active' : 'Unused'}
                        style={{ minWidth: 64, flexShrink: 0, justifyContent: 'center' }}
                      />
                    )}
                    <IconButton
                      size="xs"
                      variant="standard"
                      className="dk-tone-error"
                      disabled={pageDisabled}
                      icon={ICON_SVG.deleteOutlined}
                      aria-label={`Remove channel ${channel.channel.trim() || i + 1}`}
                      onClick={() => removeChannel(i)}
                    />
                  </Inline>
                  {active &&
                    (() => {
                      const excludedRelays = channel.relays.filter(
                        (relay) => !openableRelays.includes(relay),
                      );
                      if (openableRelays.length === 0 && excludedRelays.length === 0) return null;
                      return (
                        <Inline gap={6} align="center" wrap>
                          <Typography
                            as="span"
                            variant="labelSmall"
                            tone="muted"
                            style={{ fontWeight: 500, marginRight: 2 }}
                          >
                            Relays
                          </Typography>
                          {openableRelays.length > 0 && (
                            <MobileFilterChip
                              label="All relays"
                              selected={channel.relays.length === 0}
                              onClick={() => clearChannelRelays(i)}
                            />
                          )}
                          {openableRelays.map((relay) => (
                            <MobileFilterChip
                              key={relay}
                              label={relayLabel(prefs?.relayLabels, relay)}
                              selected={channel.relays.includes(relay)}
                              showCheck
                              onClick={() => toggleChannelRelay(i, relay)}
                            />
                          ))}
                          {excludedRelays.map((relay) => (
                            <StatusChip
                              key={relay}
                              size="sm"
                              tone="neutral"
                              label={`${relayLabel(prefs?.relayLabels, relay)} (stored, can't be opened)`}
                            />
                          ))}
                        </Inline>
                      );
                    })()}
                </Stack>
              </Surface>
            );
          })
        )}
      </Stack>
      <div style={{ alignSelf: 'flex-start' }}>
        <FieldRow
          disabled={pageDisabled}
          control={
            <Switch
              checked={form.enabled}
              disabled={pageDisabled}
              onChange={(event) => set('enabled', event.detail.checked)}
            />
          }
          label="Save snapshots after transaction pulls"
        />
      </div>
      <Typography variant="bodyMedium" tone="muted">
        Clock offset is added to the gate&apos;s transaction time to match the recorder&apos;s
        clock. Look back limits which transactions get snapshots (recorders keep only so many days).
        Leave the password blank to keep the saved one.
      </Typography>
      {video && (
        <Typography variant="bodyMedium" tone="muted">
          Videos run from the start of the transaction&apos;s minute for 2 minutes, at the
          recorder&apos;s full quality without re-encoding (about 65 MB per channel for a 4 Mbit/s
          camera). The recorder sends them at normal playback speed, so each video takes about 2
          minutes to fetch, one at a time. H.265 cameras need a browser that plays H.265 (current
          Safari, and Chrome or Edge on most computers with hardware support).
        </Typography>
      )}
      <Inline gap={12} wrap align="center">
        <Button
          variant="filled"
          disabled={pageDisabled || busy || !isDirty}
          onClick={() => {
            void save();
          }}
        >
          Save camera settings
        </Button>
        <Button
          variant="tonal"
          disabled={pageDisabled || busy || !settings || testing}
          onClick={() => {
            void test();
          }}
        >
          Test (live picture)
        </Button>
        <Button
          variant="tonal"
          disabled={pageDisabled || busy || !settings}
          onClick={() => {
            void remove();
          }}
        >
          Remove
        </Button>
        <Button
          variant="tonal"
          className="dk-tone-error"
          disabled={pageDisabled || busy}
          onClick={() => {
            void deleteSnaps();
          }}
        >
          Delete all pictures
        </Button>
        {info && (
          <Typography variant="bodyMedium" tone="muted">
            {info}
          </Typography>
        )}
      </Inline>
      {error && <Alert severity="error">{error}</Alert>}
      {live && (
        <Inline gap={16} wrap align="flex-start">
          {live.frames.map((frame) =>
            frame.file ? (
              <figure key={frame.channel} className="snap-figure">
                <img
                  src={`${gateUrl(phone, `/snapshots/live/${frame.file}`)}?t=${live.stamp}`}
                  alt={frame.name || `Channel ${frame.channel}`}
                  style={{ maxWidth: 320 }}
                />
                <figcaption>
                  {frame.name || `Channel ${frame.channel}`} (channel {frame.channel})
                </figcaption>
              </figure>
            ) : (
              <Alert key={frame.channel} severity="error">
                Channel {frame.channel}: {frame.error}
              </Alert>
            ),
          )}
        </Inline>
      )}
    </Stack>
  );
}
