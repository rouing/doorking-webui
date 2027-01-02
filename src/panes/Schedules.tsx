import { useCallback, useEffect, useState } from 'react';
import { Button, Checkbox, Switch } from 'material/react';
import type {
  ConnType,
  GateCapabilities,
  Schedule,
  ScheduleAction,
  SchedulesReply,
  SystemFamily,
} from '../types.ts';
import { errorText, type GateApi } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { fmtTime } from '../format.ts';
import { isSeries1812, SCHEDULE_ACTIONS } from '../lib/shared.ts';
import { DormantValuesNote } from '../settings/DormantValuesNote.tsx';
import { SERIES1812_SCHEDULE_TCP_NOTE } from '../settings/relay-names-1812.ts';
import {
  Alert,
  DataTable,
  FieldRow,
  Inline,
  NativeField,
  Stack,
  Surface,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const FAILED_ROW_BG = 'color-mix(in srgb, var(--mtrl-sys-color-error) 12%, transparent)';

interface SchedulesProps {
  gapi: GateApi;
  video: boolean;
  serverInitiated?: boolean;
  systemFamily?: SystemFamily;
  connType?: ConnType;
  capabilities?: GateCapabilities | null;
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
export function Schedules({
  gapi,
  video,
  serverInitiated = true,
  systemFamily,
  connType,
  capabilities,
}: SchedulesProps) {
  const pageDisabled = usePageDisabled();
  const is1812 = isSeries1812(systemFamily ?? capabilities?.systemFamily);
  const writesEnabled = capabilities?.writesEnabled === true;
  const NAMES: Record<ScheduleAction, string> = {
    send: 'Send to gate',
    residents: 'Pull residents',
    transactions: 'Pull transactions',
    snapshots: video ? 'Camera videos' : 'Camera snapshots',
  };
  const LABELS: Record<ScheduleAction, string> = {
    send: 'Send working copy to gate',
    residents: 'Pull residents',
    transactions: 'Pull transactions',
    snapshots: video ? 'Get camera videos' : 'Get camera snapshots',
  };
  const defaultActions: ScheduleAction[] = serverInitiated ? ['transactions'] : ['snapshots'];
  const [list, setList] = useState<SchedulesReply | null>(null);
  const [info, setInfo] = useState('Loading…');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string | null>(null); // id in the form, or null when adding
  const [storedActions, setStoredActions] = useState<ScheduleAction[]>([]);
  const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [time, setTime] = useState('02:00');
  const [actions, setActions] = useState<ScheduleAction[]>(defaultActions);
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [formInfo, setFormInfo] = useState('');
  const [formError, setFormError] = useState('');
  const [dialog, confirm, dismissConfirm] = useConfirm();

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
  useEffect(() => {
    void load();
  }, [load]);

  const isActionAvailable = (action: ScheduleAction) =>
    (serverInitiated || action === 'snapshots') && (writesEnabled || action !== 'send');
  const shouldKeepAction = (action: ScheduleAction) =>
    isActionAvailable(action) || (editing !== null && storedActions.includes(action));

  useEffect(() => {
    dismissConfirm();
  }, [dismissConfirm, serverInitiated, writesEnabled]);

  useEffect(() => {
    setActions((prev) => {
      const next = prev.filter(
        (action) =>
          ((serverInitiated || action === 'snapshots') && (writesEnabled || action !== 'send')) ||
          (editing !== null && storedActions.includes(action)),
      );
      if (next.length === prev.length) return prev;
      if (editing !== null) return next;
      return next.length > 0 ? next : !serverInitiated ? ['snapshots'] : [];
    });
  }, [editing, storedActions, serverInitiated, writesEnabled]);

  const fill = (schedule: Schedule | null) => {
    setEditing(schedule ? schedule.id : null);
    setStoredActions(schedule ? schedule.actions : []);
    setDays(schedule ? schedule.days : [0, 1, 2, 3, 4, 5, 6]);
    setTime(schedule ? schedule.time : '02:00');
    setActions(schedule ? schedule.actions : defaultActions);
    setEnabled(schedule ? schedule.enabled : true);
    setFormInfo('');
    setFormError('');
  };
  const toggle = <T,>(items: T[], item: T, on: boolean) =>
    on
      ? [...items.filter((other) => other !== item), item]
      : items.filter((other) => other !== item);

  const pausedActions =
    editing !== null
      ? actions.filter((action) => !isActionAvailable(action) && storedActions.includes(action))
      : [];

  async function save() {
    if (saving || pageDisabled) return;
    const body = {
      days: [...days].sort((a, b) => a - b),
      time,
      actions: SCHEDULE_ACTIONS.filter(
        (action) => actions.includes(action) && shouldKeepAction(action),
      ),
      enabled,
    };
    if (
      body.actions.includes('send') &&
      !(await confirm({
        title: 'Save this schedule?',
        action: 'Save',
        body: 'This schedule sends the working copy to the gate without asking.',
      }))
    )
      return;
    setSaving(true);
    setFormError('');
    setFormInfo('Saving…');
    try {
      await (editing
        ? gapi('PUT', `/schedules/${encodeURIComponent(editing)}`, body)
        : gapi('POST', '/schedules', body));
      fill(null);
      setFormInfo("Saved. It runs with the gate's saved connection.");
      await load();
    } catch (err) {
      setFormInfo('');
      setFormError(`Save failed: ${errorText(err)}`);
    } finally {
      setSaving(false);
    }
  }

  const act = async (fn: () => Promise<unknown>) => {
    if (actionBusy || pageDisabled) return;
    setActionBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setActionBusy(false);
    }
  };
  const runNow = (schedule: Schedule) =>
    act(async () => {
      await gapi('POST', `/schedules/${encodeURIComponent(schedule.id)}/run`, {});
      await load();
      setInfo('Queued. Progress shows under Gate connection.');
    });
  const remove = async (schedule: Schedule) => {
    if (actionBusy || pageDisabled) return;
    if (!(await confirm({ title: 'Delete this schedule?', action: 'Delete', color: 'red' })))
      return;
    await act(async () => {
      await gapi('DELETE', `/schedules/${encodeURIComponent(schedule.id)}`);
      if (editing === schedule.id) fill(null);
      await load();
    });
  };

  return (
    <Stack gap={16}>
      {dialog}
      <Typography variant="headlineSmall" as="h2">
        Schedules
      </Typography>
      <Typography variant="bodyMedium" tone="muted">
        The server runs these at the set days and time (the server&apos;s local time), even when no
        one is signed in. They use the gate&apos;s saved connection (System Settings → Gate
        connection). A time missed while the server was stopped runs once when it starts. Send to
        gate runs only when the working copy has changes, and runs before the pulls.
      </Typography>
      {!serverInitiated && (
        <Alert severity="info">
          This gate uses Local RS-232 (Web Serial), so the server cannot initiate pulls or sends on
          a schedule. Camera snapshot/video schedules still run normally.
        </Alert>
      )}
      {is1812 && connType === 'network_tcp' && (
        <Alert severity="info">{SERIES1812_SCHEDULE_TCP_NOTE}</Alert>
      )}
      {serverInitiated && !writesEnabled && (
        <Alert severity="info">
          Sending to this 1812 gate is currently disabled, so scheduled &ldquo;Send to gate&rdquo;
          actions are unavailable.
        </Alert>
      )}
      <Surface level={1} pad={20}>
        <Stack gap={16}>
          <Typography variant="titleLarge" as="h3">
            {editing ? 'Edit schedule' : 'Add a schedule'}
          </Typography>
          <Inline gap={8} align="center" wrap>
            <Typography variant="bodyMedium" as="span" style={{ fontWeight: 500, marginRight: 4 }}>
              Days:
            </Typography>
            {DAYS.map((day, i) => (
              <FieldRow
                key={day}
                disabled={pageDisabled}
                control={
                  <Checkbox
                    checked={days.includes(i)}
                    disabled={pageDisabled}
                    onChange={(event) => setDays(toggle(days, i, event.detail.checked))}
                  />
                }
                label={day}
              />
            ))}
          </Inline>
          <Inline gap={12} align="center" wrap>
            <Typography variant="bodyMedium" as="span" style={{ fontWeight: 500 }}>
              Time
            </Typography>
            <NativeField
              type="time"
              value={time}
              aria-label="Schedule time"
              disabled={pageDisabled}
              onChange={(event) => setTime(event.target.value)}
            />
            <Typography variant="bodyMedium" as="span" style={{ fontWeight: 500 }}>
              Transfers:
            </Typography>
            {SCHEDULE_ACTIONS.map((action) => {
              const disabled = pageDisabled || !isActionAvailable(action);
              return (
                <FieldRow
                  key={action}
                  disabled={disabled}
                  control={
                    <Switch
                      disabled={disabled}
                      checked={actions.includes(action)}
                      onChange={(event) =>
                        setActions(toggle(actions, action, event.detail.checked))
                      }
                    />
                  }
                  label={LABELS[action]}
                />
              );
            })}
            <FieldRow
              disabled={pageDisabled}
              control={
                <Switch
                  disabled={pageDisabled}
                  checked={enabled}
                  onChange={(event) => setEnabled(event.detail.checked)}
                />
              }
              label="Enabled"
            />
          </Inline>
          {editing !== null && pausedActions.length > 0 && (
            <DormantValuesNote
              message={`Stored on this schedule but paused right now: ${pausedActions.map((action) => NAMES[action]).join(', ')}. Saving preserves them.`}
            />
          )}
          {formError && <Alert severity="error">{formError}</Alert>}
          <Inline gap={12} align="center" wrap>
            <Button variant="filled" disabled={saving || pageDisabled} onClick={save}>
              Save schedule
            </Button>
            {editing && (
              <Button variant="tonal" disabled={saving || pageDisabled} onClick={() => fill(null)}>
                Cancel edit
              </Button>
            )}
            {formInfo && (
              <Typography variant="bodyMedium" tone="muted">
                {formInfo}
              </Typography>
            )}
          </Inline>
        </Stack>
      </Surface>
      <Stack gap={12}>
        <Typography variant="titleLarge" as="h3">
          Schedules for this gate
        </Typography>
        <Inline gap={12} align="center" wrap>
          <Button variant="tonal" size="s" disabled={pageDisabled} onClick={load}>
            Refresh
          </Button>
          {info && (
            <Typography variant="bodyMedium" tone="muted">
              {info}
            </Typography>
          )}
        </Inline>
        {error && <Alert severity="error">{error}</Alert>}
        <TableContainer>
          <DataTable>
            <TableHead>
              <TableRow>
                {[
                  'Days',
                  'Time',
                  'Transfers',
                  'Enabled',
                  'Saved by',
                  'Next run',
                  'Last run',
                  'Last result',
                  '',
                ].map((header, i) => (
                  <TableCell header key={i}>
                    {header}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {(list?.schedules || []).map((schedule) => {
                const result = schedule.queued
                  ? 'Queued'
                  : schedule.lastResult === 'failed'
                    ? `Failed: ${schedule.lastError || ''}`
                    : schedule.lastResult === 'done'
                      ? `OK${schedule.lastError ? ` — ${schedule.lastError}` : ''}`
                      : '';
                return (
                  <TableRow
                    key={schedule.id}
                    style={{
                      backgroundColor:
                        schedule.lastResult === 'failed' && !schedule.queued
                          ? FAILED_ROW_BG
                          : undefined,
                      color: schedule.enabled
                        ? undefined
                        : 'var(--mtrl-sys-color-on-surface-variant)',
                    }}
                  >
                    <TableCell label="Days">
                      {schedule.days.length === 7
                        ? 'Every day'
                        : schedule.days.map((day) => DAYS[day]).join(', ')}
                    </TableCell>
                    <TableCell label="Time">{schedule.time}</TableCell>
                    <TableCell label="Transfers">
                      {schedule.actions.map((action) => NAMES[action]).join(', ')}
                    </TableCell>
                    <TableCell label="Enabled">{schedule.enabled ? 'Yes' : 'No'}</TableCell>
                    <TableCell label="Saved by">{schedule.user}</TableCell>
                    <TableCell label="Next run">{fmtTime(schedule.nextRun)}</TableCell>
                    <TableCell label="Last run">{fmtTime(schedule.lastRun)}</TableCell>
                    <TableCell label="Last result">{result}</TableCell>
                    <TableCell>
                      <Inline gap={8}>
                        <Button
                          size="xs"
                          variant="tonal"
                          disabled={saving || pageDisabled}
                          onClick={() => fill(schedule)}
                        >
                          Edit
                        </Button>
                        <Button
                          size="xs"
                          variant="tonal"
                          disabled={actionBusy || pageDisabled}
                          onClick={() => runNow(schedule)}
                        >
                          Run now
                        </Button>
                        <Button
                          size="xs"
                          variant="tonal"
                          className="dk-tone-error"
                          disabled={actionBusy || pageDisabled}
                          onClick={() => remove(schedule)}
                        >
                          Delete
                        </Button>
                      </Inline>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </DataTable>
        </TableContainer>
      </Stack>
    </Stack>
  );
}
