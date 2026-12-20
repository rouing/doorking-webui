import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  FormControlLabel,
  IconButton,
  Paper,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined';
import type { CameraSettings, GatePrefs, SystemFamily } from '../types.ts';
import { errorText, gateUrl, type GateApi } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { openableRelaysOf, relayLabel } from '../format.ts';
import { Choice, Field } from '../panes/fields.tsx';
import { MobileFilterChip } from '../panes/MobilePrimitives.tsx';

type LiveFrame = { channel: number; name?: string; file?: string; error?: string };

const nums = (list: number[]): string[] => list.map(String);

// Sorted, deduplicated relay list (empty array means all relays).
const normalizeRelays = (relays: number[] | undefined): number[] =>
  (relays ? [...new Set(relays)].sort((a, b) => a - b) : []);

interface CameraFormProps {
  settings: CameraSettings | null;
  prefs?: GatePrefs;
  phone: string;
  gapi: GateApi;
  systemFamily?: SystemFamily;
  openableRelays?: number[];
  onSaved: () => Promise<void>;
}

/**
 * Gate cameras: a Dahua/Amcrest recorder reached through Dahua's P2P cloud. The password is never sent back;
 * leaving it blank keeps the saved one.
 *
 * @param props - Component props.
 * @param props.settings - Settings map or configuration.
 * @param [props.prefs] - Gate preferences (relay labels and Tracker settings for channel-to-relay mapping).
 * @param props.phone - Gate system phone number (digits or formatted).
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.onSaved - On saved.
 * @returns Rendered React element.
 */
const formFromSettings = (saved: CameraSettings | null) => ({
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

const channelsSignature = (list: { channel: string; name: string; relays: number[] }[]) =>
  JSON.stringify(list.map((c) => [c.channel, c.name, c.relays]));

export function CameraForm({ settings, prefs, phone, gapi, systemFamily, openableRelays: serverOpenableRelays, onSaved }: CameraFormProps) {
  const openableRelays = openableRelaysOf(prefs, systemFamily, serverOpenableRelays);
  const nextRowId = useRef((settings?.channels?.length || 0) + 1);
  const mapChannels = (saved: CameraSettings | null) => (saved?.channels || []).map((channel) => ({
    id: nextRowId.current++,
    channel: String(channel.channel),
    name: channel.name || '',
    relays: normalizeRelays(channel.relays),
  }));
  const [form, setForm] = useState(() => formFromSettings(settings));
  const [channels, setChannels] = useState(() => (settings?.channels || []).map((channel, i) => ({
    id: i + 1,
    channel: String(channel.channel),
    name: channel.name || '',
    relays: normalizeRelays(channel.relays),
  })));
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [live, setLive] = useState<{ frames: LiveFrame[]; stamp: number } | null>(null);
  const [testing, setTesting] = useState(false);
  const [dialog, confirm] = useConfirm();
  const prevSettings = useRef<CameraSettings | null>(settings);
  const settingsJson = JSON.stringify(settings);
  const prevSettingsJson = useRef(settingsJson);

  useEffect(() => {
    if (prevSettingsJson.current === settingsJson) return;
    prevSettingsJson.current = settingsJson;
    const prevForm = formFromSettings(prevSettings.current);
    const nextForm = formFromSettings(settings);
    const prevChannelsSig = channelsSignature((prevSettings.current?.channels || []).map((c) => ({
      channel: String(c.channel),
      name: c.name || '',
      relays: normalizeRelays(c.relays),
    })));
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
    setChannels((cur) => (channelsSignature(cur) === prevChannelsSig ? mapChannels(settings) : cur));
  }, [settingsJson, settings]);

  const set = (key: keyof typeof form, value: string | boolean) =>
    setForm((prev) => ({ ...prev, [key]: value }));
  const video = form.mode === 'video';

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
    setChannels((prev) => prev.map((entry, j) => {
      if (j !== index) return entry;
      const next = entry.relays.includes(relay)
        ? entry.relays.filter((item) => item !== relay)
        : normalizeRelays([...entry.relays, relay]);
      return { ...entry, relays: next };
    }));
  };

  const clearChannelRelays = (index: number) => {
    setChannels((prev) => prev.map((entry, j) => (j === index ? { ...entry, relays: [] } : entry)));
  };

  const run = async (fn: () => Promise<void>) => {
    setError('');
    try { await fn(); } catch (err) { setInfo(''); setError(errorText(err)); }
  };
  const save = () => run(async () => {
    const keep = Number(form.keepDays);
    if (keep && keep !== (settings?.keepDays || 0) && !await confirm({ title: `Keep pictures for ${keep} days?`, action: 'Save', color: 'red',
      body: `Pictures and videos older than ${keep} days are deleted now, and each day from then on. This cannot be undone.` })) return;
    setInfo('Saving…');
    try {
      await gapi('PUT', '/cameras', {
        ...form,
        channels: channels.map((channel) => ({
          channel: channel.channel.trim(),
          name: channel.name,
          relays: channel.relays,
        })),
      });
    } catch (err) {
      setInfo('');
      setError(`Save failed: ${errorText(err)}`);
      return;
    }
    set('password', '');
    setInfo('Saved. Use Test to check the login and channels.');
    await onSaved();
  });
  const test = () => run(async () => {
    setInfo('Connecting to the recorder… (up to a minute)');
    setTesting(true);
    try {
      const reply = await gapi<{ channels: LiveFrame[] }>('POST', '/cameras/test', {});
      setLive({ frames: reply.channels, stamp: Date.now() });
      setInfo(`Live pictures from ${reply.channels.filter((channel) => channel.file).length} of ${reply.channels.length} channels.`);
    } catch (err) {
      setInfo('');
      setError(`Test failed: ${errorText(err)}`);
    }
    setTesting(false);
  });
  const remove = () => run(async () => {
    if (!await confirm({ title: 'Remove the camera settings for this gate?', body: 'Saved snapshots are kept.', action: 'Remove', color: 'red' })) return;
    await gapi('DELETE', '/cameras');
    setForm(formFromSettings(null));
    setChannels([]);
    setLive(null);
    setInfo('Removed.');
    await onSaved();
  });
  const deleteSnaps = () => run(async () => {
    if (!await confirm({ title: 'Delete all saved camera pictures for this gate?', action: 'Delete all', color: 'red',
      body: 'This cannot be undone. Transactions still in the look-back period get new pictures on the next snapshot run.' })) return;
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
    <Stack spacing={2}>
      {dialog}
      <Typography variant="body2" color="text.secondary">
        A Dahua/Amcrest recorder reached through Dahua&apos;s P2P cloud (as DMSS/SmartPSS do). After each transactions pull, including
        scheduled pulls, frames (or a 2-minute video) from each channel for every new transaction&apos;s minute are saved and shown on the
        Transactions page. Stored locally and <strong>shared by every account that manages this gate</strong>; the password is
        encrypted in the local database.
      </Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(3, 1fr)' }, gap: 2 }}>
            <Field label="Recorder serial" help="cameraSerial">
              <TextField size="small" autoComplete="off" value={form.serial} slotProps={{ htmlInput: { 'aria-label': 'Recorder serial' } }} onChange={(event) => set('serial', event.target.value)} />
            </Field>
            <Field label="Username">
              <TextField size="small" autoComplete="off" value={form.username} slotProps={{ htmlInput: { 'aria-label': 'Recorder username' } }} onChange={(event) => set('username', event.target.value)} />
            </Field>
            <Field label="Password">
              <TextField
                size="small"
                type="password"
                autoComplete="new-password"
                value={form.password}
                placeholder={settings ? 'saved (leave blank to keep)' : ''}
                slotProps={{ htmlInput: { 'aria-label': 'Recorder password' } }}
                onChange={(event) => set('password', event.target.value)}
              />
            </Field>
            <Field label="Clock offset (seconds)" help="clockOffset">
              <TextField size="small" type="number" value={form.clockOffset} slotProps={{ htmlInput: { step: 1, 'aria-label': 'Clock offset (seconds)' } }} onChange={(event) => set('clockOffset', event.target.value)} />
            </Field>
            <Field label="Save" help="cameraMode">
              <Choice value={form.mode} ariaLabel="Camera save mode" onChange={(value) => set('mode', value)} options={[['snapshots', 'Snapshots (pictures)'], ['video', '2-minute video clips']]} />
            </Field>
            <Field label="Frames per transaction" help="cameraFrames">
              <Choice value={form.frames} ariaLabel="Frames per transaction" onChange={(value) => set('frames', value)} options={nums([1, 2, 3, 4, 6])} disabled={video} />
            </Field>
            <Field label="Frames after the minute" help="cameraFramesAfter">
              <Choice value={form.framesAfter} ariaLabel="Frames after the minute" onChange={(value) => set('framesAfter', value)} options={nums([0, 1, 2, 3, 4, 6])} disabled={video} />
            </Field>
            <Field label="Video tries">
              <Choice value={form.clipTries} ariaLabel="Video tries" onChange={(value) => set('clipTries', value)} options={nums([1, 2, 3, 4, 5])} disabled={!video} />
            </Field>
            <Field label="Transactions" help="cameraEvents">
              <Choice value={form.events} ariaLabel="Transactions to capture" onChange={(value) => set('events', value)} options={[['access', 'Admitted and denied entries'], ['all', 'All']]} />
            </Field>
            <Field label="Keep pictures" help="cameraKeep">
              <Choice value={form.keepDays} ariaLabel="Keep pictures" onChange={(value) => set('keepDays', value)}
                options={[['15', '15 days'], ['30', '30 days'], ['60', '60 days'], ['90', '90 days'], ['0', 'Forever']]} />
            </Field>
            <Field label="Look back (hours)" help="cameraLookBack">
              <TextField size="small" type="number" value={form.backfillHours} slotProps={{ htmlInput: { min: 0, max: 720, step: 1, 'aria-label': 'Look back (hours)' } }} onChange={(event) => set('backfillHours', event.target.value)} />
            </Field>
          </Box>
          <Stack spacing={1} sx={{ width: '100%', maxWidth: 640 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                Channels{channels.length > 0 ? ` (${channels.length})` : ''}
              </Typography>
              <Button size="small" variant="outlined" startIcon={<AddIcon />} onClick={addChannel}>
                Add channel
              </Button>
            </Stack>
            {channels.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                No channels configured yet. Click <strong>Add channel</strong> to add a camera channel.
              </Typography>
            ) : channels.map((channel, i) => {
              const active = Boolean(channel.channel.trim());
              return (
                <Paper key={channel.id} variant="outlined" sx={{ px: 1.5, py: 0.75, width: '100%', boxSizing: 'border-box' }}>
                  <Stack spacing={1}>
                    <Stack direction="row" spacing={1} sx={{ alignItems: 'center', width: '100%' }}>
                      <Chip size="small" label={`Ch ${i + 1}`} sx={{ minWidth: 48, flexShrink: 0 }} />
                      <TextField
                        size="small"
                        placeholder="#"
                        value={channel.channel}
                        slotProps={{ htmlInput: { inputMode: 'numeric', 'aria-label': `Channel row ${i + 1} number` } }}
                        sx={{
                          width: '6.5ch',
                          flexShrink: 0,
                          '& .MuiInputBase-input': { py: 0.5, px: 0.75, fontSize: '0.85rem', textAlign: 'center', fontVariantNumeric: 'tabular-nums' },
                        }}
                        onChange={(event) => setChannels((prev) => prev.map((entry, j) => (j === i ? { ...entry, channel: event.target.value } : entry)))}
                      />
                      <TextField
                        size="small"
                        placeholder="Channel name"
                        value={channel.name}
                        slotProps={{ htmlInput: { maxLength: 40, 'aria-label': `Channel row ${i + 1} name` } }}
                        sx={{ flex: '1 1 auto', minWidth: 0, '& .MuiInputBase-input': { py: 0.5, px: 1, fontSize: '0.85rem' } }}
                        onChange={(event) => setChannels((prev) => prev.map((entry, j) => (j === i ? { ...entry, name: event.target.value } : entry)))}
                      />
                      <Chip
                        size="small"
                        color={active ? 'success' : 'default'}
                        label={active ? 'Active' : 'Unused'}
                        sx={{ minWidth: 64, flexShrink: 0, display: { xs: 'none', sm: 'inline-flex' } }}
                      />
                      <IconButton
                        size="small"
                        color="error"
                        aria-label={`Remove channel ${channel.channel.trim() || i + 1}`}
                        onClick={() => removeChannel(i)}
                      >
                        <DeleteOutlinedIcon fontSize="small" />
                      </IconButton>
                    </Stack>
                    {active && openableRelays.length > 0 && (
                      <Stack direction="row" sx={{ gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 500, mr: 0.25 }}>
                          Relays
                        </Typography>
                        <MobileFilterChip
                          label="All relays"
                          selected={channel.relays.length === 0}
                          onClick={() => clearChannelRelays(i)}
                        />
                        {openableRelays.map((relay) => (
                          <MobileFilterChip
                            key={relay}
                            label={relayLabel(prefs?.relayLabels, relay)}
                            selected={channel.relays.includes(relay)}
                            showCheck
                            onClick={() => toggleChannelRelay(i, relay)}
                          />
                        ))}
                      </Stack>
                    )}
                  </Stack>
                </Paper>
              );
            })}
          </Stack>
          <FormControlLabel
            sx={{ mr: 0, alignSelf: 'flex-start' }}
            control={<Switch size="small" checked={form.enabled} onChange={(_, checked) => set('enabled', checked)} />}
            label="Save snapshots after transaction pulls"
          />
          <Typography variant="body2" color="text.secondary">
            Clock offset is added to the gate&apos;s transaction time to match the recorder&apos;s clock. Look back limits which transactions get
            snapshots (recorders keep only so many days). Leave the password blank to keep the saved one.
          </Typography>
          {video && (
            <Typography variant="body2" color="text.secondary">
              Videos run from the start of the transaction&apos;s minute for 2 minutes, at the recorder&apos;s full quality without re-encoding (about
              65 MB per channel for a 4 Mbit/s camera). The recorder sends them at normal playback speed, so each video takes about 2 minutes
              to fetch, one at a time. H.265 cameras need a browser that plays H.265 (current Safari, and Chrome or Edge on most computers
              with hardware support).
            </Typography>
          )}
          <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
            <Button variant="contained" onClick={save}>Save camera settings</Button>
            <Button variant="outlined" onClick={test} disabled={!settings || testing}>Test (live picture)</Button>
            <Button variant="outlined" color="inherit" onClick={remove} disabled={!settings}>Remove</Button>
            <Button variant="outlined" color="error" onClick={deleteSnaps}>Delete all pictures</Button>
            {info && <Typography variant="body2" color="text.secondary">{info}</Typography>}
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
          {live && (
            <Stack direction="row" spacing={2} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
              {live.frames.map((frame) => (frame.file ? (
                <figure key={frame.channel} className="snap-figure">
                  <img src={`${gateUrl(phone, `/snapshots/live/${frame.file}`)}?t=${live.stamp}`} alt={frame.name || `Channel ${frame.channel}`} style={{ maxWidth: 320 }} />
                  <figcaption>{frame.name || `Channel ${frame.channel}`} (channel {frame.channel})</figcaption>
                </figure>
              ) : (
                <Alert key={frame.channel} severity="error">Channel {frame.channel}: {frame.error}</Alert>
              )))}
            </Stack>
          )}
    </Stack>
  );
}
