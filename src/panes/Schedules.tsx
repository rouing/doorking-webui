import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  CardContent,
  Checkbox,
  FormControlLabel,
  Paper,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import type { ConnType, GateCapabilities, Schedule, ScheduleAction, SchedulesReply, SystemFamily } from '../types.ts';
import { errorText, type GateApi } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { fmtTime } from '../format.ts';
import { isSeries1812, SCHEDULE_ACTIONS } from '../lib/shared.ts';
import { SERIES1812_SCHEDULE_TCP_NOTE } from '../settings/relayNames1812.ts';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

interface SchedulesProps {
  gapi: GateApi;
  video: boolean;
  serverInitiated?: boolean;
  systemFamily?: SystemFamily;
  connType?: ConnType;
  capabilities?: Partial<GateCapabilities>;
}

/**
 * This gate's scheduled transfers (days 0-6 = Sun-Sat, 24-hour time), run by the server with the gate's saved connection.
 *
 * @param props - Component props.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.video - Clip duration in seconds (`0` for a single still frame).
 * @param [props.serverInitiated] - False for Local RS-232 gates (disables server-initiated pulls/sends, keeps snapshots).
 * @returns Rendered React element.
 */
export function Schedules({ gapi, video, serverInitiated = true, systemFamily, connType, capabilities }: SchedulesProps) {
  const is1812 = isSeries1812(systemFamily ?? capabilities?.systemFamily);
  const writesEnabled = capabilities?.writesEnabled !== false;
  const NAMES: Record<ScheduleAction, string> = { send: 'Send to gate', residents: 'Pull residents', transactions: 'Pull transactions',
    snapshots: video ? 'Camera videos' : 'Camera snapshots' };
  const LABELS: Record<ScheduleAction, string> = { send: 'Send working copy to gate', residents: 'Pull residents',
    transactions: 'Pull transactions', snapshots: video ? 'Get camera videos' : 'Get camera snapshots' };
  const defaultActions: ScheduleAction[] = serverInitiated ? ['transactions'] : ['snapshots'];
  const [list, setList] = useState<SchedulesReply | null>(null);
  const [info, setInfo] = useState('Loading…');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string | null>(null); // id in the form, or null when adding
  const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [time, setTime] = useState('02:00');
  const [actions, setActions] = useState<ScheduleAction[]>(defaultActions);
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [formInfo, setFormInfo] = useState('');
  const [formError, setFormError] = useState('');
  const [dialog, confirm] = useConfirm();

  const load = useCallback(async () => {
    setError('');
    try {
      const reply = await gapi<SchedulesReply>('GET', '/schedules');
      setList(reply);
      setInfo(`${reply.schedules.length} schedule${reply.schedules.length === 1 ? '' : 's'}`);
    } catch (err) {
      setInfo('');
      setError(errorText(err));
    }
  }, [gapi]);
  useEffect(() => { load(); }, [load]);

  const fill = (schedule: Schedule | null) => {
    setEditing(schedule ? schedule.id : null);
    setDays(schedule ? schedule.days : [0, 1, 2, 3, 4, 5, 6]);
    setTime(schedule ? schedule.time : '02:00');
    const nextActions = schedule ? schedule.actions : defaultActions;
    setActions(serverInitiated ? nextActions : nextActions.filter((a) => a === 'snapshots'));
    setEnabled(schedule ? schedule.enabled : true);
    setFormInfo('');
    setFormError('');
  };
  const toggle = <T,>(items: T[], item: T, on: boolean) => (on ? [...items.filter((other) => other !== item), item] : items.filter((other) => other !== item));

  useEffect(() => {
    if (!serverInitiated) {
      setActions((cur) => {
        const filtered = cur.filter((a) => a === 'snapshots');
        return filtered.length ? filtered : ['snapshots'];
      });
    }
  }, [serverInitiated]);

  async function save() {
    if (saving) return;
    const allowed = serverInitiated
      ? (writesEnabled ? actions : actions.filter((a) => a !== 'send'))
      : actions.filter((a) => a === 'snapshots');
    const body = { days: [...days].sort((a, b) => a - b), time, actions: SCHEDULE_ACTIONS.filter((action) => allowed.includes(action)), enabled };
    if (body.actions.includes('send') && !await confirm({
      title: 'Save this schedule?', action: 'Save',
      body: 'This schedule sends the working copy to the gate without asking.',
    })) return;
    setSaving(true);
    setFormError('');
    setFormInfo('Saving…');
    try {
      await (editing ? gapi('PUT', `/schedules/${encodeURIComponent(editing)}`, body) : gapi('POST', '/schedules', body));
      fill(null);
      setFormInfo('Saved. It runs with the gate\'s saved connection.');
      await load();
    } catch (err) {
      setFormInfo('');
      setFormError(`Save failed: ${errorText(err)}`);
    } finally {
      setSaving(false);
    }
  }

  const act = async (fn: () => Promise<unknown>) => {
    if (actionBusy) return;
    setActionBusy(true);
    setError('');
    try { await fn(); } catch (err) { setError(errorText(err)); }
    finally { setActionBusy(false); }
  };
  const runNow = (schedule: Schedule) => act(async () => {
    await gapi('POST', `/schedules/${encodeURIComponent(schedule.id)}/run`, {});
    await load();
    setInfo('Queued. Progress shows under Gate connection.');
  });
  const remove = async (schedule: Schedule) => {
    if (actionBusy) return;
    if (!await confirm({ title: 'Delete this schedule?', action: 'Delete', color: 'red' })) return;
    await act(async () => {
      await gapi('DELETE', `/schedules/${encodeURIComponent(schedule.id)}`);
      if (editing === schedule.id) fill(null);
      await load();
    });
  };

  return (
    <Stack spacing={2}>
      {dialog}
      <Typography variant="h5">Schedules</Typography>
      <Typography variant="body2" color="text.secondary">
        The server runs these at the set days and time (the server&apos;s local time), even when no one is signed in. They use the
        gate&apos;s saved connection (System Settings → Gate connection). A time missed while the server was stopped runs once when it starts. Send to gate runs
        only when the working copy has changes, and runs before the pulls.
      </Typography>
      {!serverInitiated && (
        <Alert severity="info">
          This gate uses Local RS-232 (Web Serial), so the server cannot initiate pulls or sends on a schedule. Camera snapshot/video schedules still run normally.
        </Alert>
      )}
      {is1812 && connType === 'network_tcp' && (
        <Alert severity="info">{SERIES1812_SCHEDULE_TCP_NOTE}</Alert>
      )}
      {serverInitiated && !writesEnabled && (
        <Alert severity="info">
          Sending to this 1812 gate is currently disabled, so scheduled &ldquo;Send to gate&rdquo; actions are unavailable.
        </Alert>
      )}
      <Card>
        <CardContent>
          <Stack spacing={2}>
            <Typography variant="h6">{editing ? 'Edit schedule' : 'Add a schedule'}</Typography>
            <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Typography variant="body2" sx={{ fontWeight: 500, mr: 0.5 }}>Days:</Typography>
              {DAYS.map((day, i) => (
                <FormControlLabel
                  key={day}
                  control={<Checkbox size="small" checked={days.includes(i)} onChange={(event) => setDays(toggle(days, i, event.target.checked))} />}
                  label={<Typography variant="body2">{day}</Typography>}
                />
              ))}
            </Stack>
            <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Typography variant="body2" sx={{ fontWeight: 500 }}>Time</Typography>
              <TextField
                size="small"
                type="time"
                value={time}
                slotProps={{ htmlInput: { 'aria-label': 'Schedule time' } }}
                onChange={(event) => setTime(event.target.value)}
              />
              <Typography variant="body2" sx={{ fontWeight: 500 }}>Transfers:</Typography>
              {SCHEDULE_ACTIONS.map((action) => {
                const disabled = (!serverInitiated && action !== 'snapshots') || (action === 'send' && !writesEnabled);
                return (
                  <FormControlLabel
                    key={action}
                    disabled={disabled}
                    control={
                      <Switch
                        size="small"
                        disabled={disabled}
                        checked={!disabled && actions.includes(action)}
                        onChange={(event) => setActions(toggle(actions, action, event.target.checked))}
                      />
                    }
                    label={<Typography variant="body2">{LABELS[action]}</Typography>}
                  />
                );
              })}
              <FormControlLabel
                control={<Switch size="small" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />}
                label={<Typography variant="body2">Enabled</Typography>}
              />
            </Stack>
            {formError && <Alert severity="error">{formError}</Alert>}
            <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Button variant="contained" disabled={saving} onClick={save}>Save schedule</Button>
              {editing && <Button variant="outlined" color="inherit" disabled={saving} onClick={() => fill(null)}>Cancel edit</Button>}
              {formInfo && <Typography variant="body2" color="text.secondary">{formInfo}</Typography>}
            </Stack>
          </Stack>
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <Typography variant="h6" gutterBottom>Schedules for this gate</Typography>
          <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', mb: 1.5 }}>
            <Button variant="outlined" color="inherit" onClick={load}>Refresh</Button>
            {info && <Typography variant="body2" color="text.secondary">{info}</Typography>}
          </Stack>
          {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}
          <TableContainer component={Paper} variant="outlined">
            <Table size="small">
              <TableHead>
                <TableRow>
                  {['Days', 'Time', 'Transfers', 'Enabled', 'Saved by', 'Next run', 'Last run', 'Last result', ''].map((header, i) => (
                    <TableCell key={i}>{header}</TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {(list?.schedules || []).map((schedule) => {
                  const result = schedule.queued ? 'Queued' : schedule.lastResult === 'failed' ? `Failed: ${schedule.lastError || ''}`
                    : schedule.lastResult === 'done' ? `OK${schedule.lastError ? ` — ${schedule.lastError}` : ''}` : '';
                  return (
                    <TableRow
                      key={schedule.id}
                      sx={{
                        bgcolor: schedule.lastResult === 'failed' && !schedule.queued ? (theme) => alpha(theme.palette.error.main, 0.12) : undefined,
                        color: schedule.enabled ? undefined : 'text.secondary',
                      }}
                    >
                      <TableCell>{schedule.days.length === 7 ? 'Every day' : schedule.days.map((day) => DAYS[day]).join(', ')}</TableCell>
                      <TableCell>{schedule.time}</TableCell>
                      <TableCell>{schedule.actions.map((action) => NAMES[action]).join(', ')}</TableCell>
                      <TableCell>{schedule.enabled ? 'Yes' : 'No'}</TableCell>
                      <TableCell>{schedule.user}</TableCell>
                      <TableCell>{fmtTime(schedule.nextRun)}</TableCell>
                      <TableCell>{fmtTime(schedule.lastRun)}</TableCell>
                      <TableCell>{result}</TableCell>
                      <TableCell>
                        <Stack direction="row" spacing={1}>
                          <Button size="small" variant="outlined" color="inherit" disabled={saving} onClick={() => fill(schedule)}>Edit</Button>
                          <Button size="small" variant="outlined" color="inherit" disabled={actionBusy} onClick={() => runNow(schedule)}>Run now</Button>
                          <Button size="small" variant="outlined" color="error" disabled={actionBusy} onClick={() => remove(schedule)}>Delete</Button>
                        </Stack>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </CardContent>
      </Card>
    </Stack>
  );
}
