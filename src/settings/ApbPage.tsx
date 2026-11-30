import type { ReactNode } from 'react';
import {
  Chip,
  Paper,
  Stack,
  Switch,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { Choice } from '../panes/fields.tsx';
import type { GateSettingRow } from '../types.ts';
import type { GateApi } from '../api.ts';
import { relayLabel } from '../format.ts';
import { HelpTip } from '../HelpTip.tsx';
import { usePhone } from '../phone.ts';
import { GroupPage, Head, rowState, setBit, TimeBox, TogglePill, WeekdayRow } from './GroupPage.tsx';
import { useGateSettings, type GateSettings } from './useGateSettings.ts';

const MAX_RELAYS = 10;
/** Values Clear sets (every setting on the page back to unset). */
const CLEAR: Record<string, string> = {
  apbMode: 'Off', apbRelaysIn: '', apbRelaysOut: '', apbCounterEvery: 'Off', apbCounterReset: '', apbResyncAll: 'No',
  apbResyncList: '', apbScheduleEnabled: 'No', apbScheduleDays: '0000000', apbScheduleTime: '',
};
/** "?" tip of each row (a key in HELP). */
const ROW_HELP: Record<string, string> = {
  'True Anti Passback': 'apbMode', 'Relays In': 'apbRelays', 'Relays Out': 'apbRelays', 'Record Facility Counter Every': 'apbCounter',
  'Reset Facility Counter to': 'apbCounter', 'Re-Sync': 'apbResync', 'Enable Scheduled Re-Sync All': 'apbResync',
};

interface GateChoiceProps {
  value: string;
  options: string[];
  onChange: (v: string) => void;
  ariaLabel?: string;
}

/**
 * The gate's own value stays in the list even when it isn't one of the usual ones.
 *
 * @param props - Component props.
 * @param props.value - Input value.
 * @param props.options - Optional settings.
 * @param props.onChange - Callback invoked when the value changes.
 * @param props.ariaLabel - Accessible label for the select control.
 * @returns Rendered React element.
 */
function GateChoice({ value, options, onChange, ariaLabel }: GateChoiceProps) {
  return <Choice size="1" value={value} ariaLabel={ariaLabel} options={options.includes(value) ? options : [...options, value]} onChange={onChange} />;
}

interface RelayPicksProps {
  settings: GateSettings;
  setting: GateSettingRow;
  name: (relay: number) => string;
  shown: number[];
}

/**
 * In/Out relays: checkboxes for the shown relays; hidden relays already set are kept. At most 10 in total.
 *
 * @param props - Component props.
 * @param props.settings - Settings map or configuration.
 * @param props.setting - Setting.
 * @param props.name - Display name or filename.
 * @param props.shown - Shown.
 * @returns Rendered React element.
 */
function RelayPicks({ settings, setting, name, shown }: RelayPicksProps) {
  const on = new Set(settings.current(setting).split(',').filter(Boolean).map(Number));
  const set = (relay: number, picked: boolean) => {
    on.delete(relay);
    if (picked) on.add(relay);
    settings.edit(setting, [...on].sort((a, b) => a - b).join(','));
  };
  return (
    <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
      {shown.map((relay) => {
        const active = on.has(relay);
        const label = name(relay);
        return (
          <TogglePill
            key={relay}
            label={label}
            ariaLabel={`Relay ${label}`}
            active={active}
            disabled={!active && on.size >= MAX_RELAYS}
            onToggle={(checked) => set(relay, checked)}
          />
        );
      })}
    </Stack>
  );
}

interface ResyncProps {
  settings: GateSettings;
  all: GateSettingRow;
  list: GateSettingRow;
}

/**
 * Re-Sync: none, all devices, or a list of up to 5 device numbers.
 *
 * @param props - Component props.
 * @param props.settings - Settings map or configuration.
 * @param props.all - All.
 * @param props.list - List of input items.
 * @returns Rendered React element.
 */
function Resync({ settings, all, list }: ResyncProps) {
  const enabled = settings.current(all) === 'Yes';
  const cur = settings.current(list);
  const slots = (cur || ',,,,').split(',');
  return (
    <Stack spacing={1.25}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <Typography variant="body2" color="text.secondary">
          Clear in/out state on all devices (optional: restrict to up to 5 specific device IDs below)
        </Typography>
        <Switch
          size="small"
          checked={enabled}
          slotProps={{ input: { 'aria-label': 'Re-Sync All Devices' } }}
          onChange={(_, on) => {
            settings.edit(all, on ? 'Yes' : 'No');
            if (!on && cur) settings.edit(list, '');
          }}
        />
      </Stack>
      {enabled && (
        <Stack spacing={0.75}>
          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 500 }}>Re-Sync List (optional device IDs)</Typography>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
            {Array.from({ length: 5 }, (_, i) => (
              <TextField
                key={i}
                size="small"
                type="number"
                value={slots[i] ?? ''}
                slotProps={{ htmlInput: { min: 1, max: 65535, 'aria-label': `Re-Sync device ${i + 1}` } }}
                sx={{ width: '9ch', '& .MuiInputBase-input': { py: 0.5, px: 1, fontSize: '0.85rem' } }}
                onChange={(event) => {
                  const next = Array.from({ length: 5 }, (__, j) => slots[j] ?? '');
                  next[i] = event.target.value.trim();
                  const joined = next.some(Boolean) ? next.join(',') : '';
                  settings.edit(list, joined);
                }}
              />
            ))}
          </Stack>
        </Stack>
      )}
    </Stack>
  );
}

interface ApbRowConfig {
  label: string;
  fields: (GateSettingRow | undefined)[];
  render: (fields: GateSettingRow[]) => ReactNode;
  inline: boolean;
  visible: boolean;
}

function allDefined(fields: (GateSettingRow | undefined)[]): fields is GateSettingRow[] {
  return fields.every((field): field is GateSettingRow => field !== undefined);
}

interface ApbPageProps {
  gapi: GateApi;
  relayLabels: Record<string, string | undefined>;
  relays: number[];
}

/**
 * Anti-Pass Back (names.bin block 20): mode, In/Out relays, facility counter, one-time re-sync and the scheduled
 * Re-Sync All. shown: relays 0-2 plus the Tracker relays.
 *
 * @param props - Component props.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.relayLabels - Relay labels.
 * @param props.relays - Relays.
 * @returns Rendered React element.
 */
export function ApbPage({ gapi, relayLabels, relays: shown }: ApbPageProps) {
  const settings = useGateSettings(gapi);
  const phone = usePhone();
  const field = (key: string) => settings.field(key);
  const name = (relay: number) => relayLabel(relayLabels, relay);
  const modeField = field('apbMode');
  const apbOn = Boolean(modeField && settings.current(modeField) !== 'Off');
  const schedEnabledField = field('apbScheduleEnabled');
  const schedTimeField = field('apbScheduleTime');
  const schedDaysField = field('apbScheduleDays');
  const schedOn = Boolean(schedEnabledField && settings.current(schedEnabledField) === 'Yes');

  const allRows: ApbRowConfig[] = [
    {
      label: 'True Anti Passback',
      fields: [modeField],
      render: ([setting]) => (
        <GateChoice value={settings.current(setting)} ariaLabel="True Anti Passback" options={['Off', 'Passive', 'Active', 'Trap']} onChange={(value) => settings.edit(setting, value)} />
      ),
      inline: true,
      visible: true,
    },
    {
      label: 'Relays In',
      fields: [field('apbRelaysIn')],
      render: ([setting]) => <RelayPicks settings={settings} setting={setting} name={name} shown={shown} />,
      inline: false,
      visible: apbOn,
    },
    {
      label: 'Relays Out',
      fields: [field('apbRelaysOut')],
      render: ([setting]) => <RelayPicks settings={settings} setting={setting} name={name} shown={shown} />,
      inline: false,
      visible: apbOn,
    },
    {
      label: 'Record Facility Counter Every',
      fields: [field('apbCounterEvery')],
      render: ([setting]) => (
        <GateChoice value={settings.current(setting)} ariaLabel="Record Facility Counter Every" options={['Off', '15 Mins', '30 Mins', 'Hour']} onChange={(value) => settings.edit(setting, value)} />
      ),
      inline: true,
      visible: apbOn,
    },
    {
      label: 'Reset Facility Counter to',
      fields: [field('apbCounterReset')],
      render: ([setting]) => (
        <TextField
          size="small"
          type="number"
          value={settings.current(setting)}
          slotProps={{ htmlInput: { min: 0, max: 65535, 'aria-label': 'Reset Facility Counter to' } }}
          sx={{ width: '10ch', '& .MuiInputBase-input': { py: 0.5, px: 1, fontSize: '0.85rem' } }}
          onChange={(event) => settings.edit(setting, event.target.value.trim())}
        />
      ),
      inline: true,
      visible: apbOn,
    },
    {
      label: 'Re-Sync',
      fields: [field('apbResyncAll'), field('apbResyncList')],
      render: ([a, setting]) => <Resync settings={settings} all={a} list={setting} />,
      inline: false,
      visible: apbOn,
    },
    {
      label: 'Enable Scheduled Re-Sync All',
      fields: [schedEnabledField, schedTimeField, schedDaysField],
      render: ([en, tm, dy]) => (
        <Stack spacing={1.25}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <Typography variant="body2" color="text.secondary">
              Automatically re-sync all devices on a recurring schedule
            </Typography>
            <Switch
              size="small"
              checked={settings.current(en) === 'Yes'}
              slotProps={{ input: { 'aria-label': 'Enable Scheduled Re-Sync All' } }}
              onChange={(_, on) => settings.edit(en, on ? 'Yes' : 'No')}
            />
          </Stack>
          {schedOn && (
            <Stack spacing={1.25}>
              <TimeBox label="Re-Sync time" fullWidth value={settings.current(tm)} ariaLabel="Scheduled Re-Sync All time" onChange={(value) => settings.edit(tm, value)} />
              <WeekdayRow
                bits={settings.current(dy)}
                labelPrefix="Re-Sync"
                onToggle={(i, on) => settings.edit(dy, setBit(settings.current(dy), i, on))}
              />
            </Stack>
          )}
        </Stack>
      ),
      inline: false,
      visible: apbOn,
    },
  ];
  const rows = allRows.filter((entry) => entry.visible);
  const intro = 'Set the anti-pass back mode, In/Out relays (up to 10 each), facility counter, one-time re-sync functions and the scheduled Re-Sync All. Anti-pass back applies only to cards in security levels 02–27; levels 01, 28, 29 and 30 are never limited by it. Clear sets every setting on this page back to unset. Edits go to the working copy (blue = unsaved, green = saved but not sent to the gate).';
  if (phone) {
    return (
      <GroupPage settings={settings} group="Anti-Pass Back" title="Anti-Pass Back" help="apb" bare clearValue={(setting) => CLEAR[setting.key]} intro={intro}>
        <Stack spacing={1.25} sx={{ width: '100%' }}>
          {rows.map(({ label, fields, render, inline }) => {
            if (!allDefined(fields)) return null;
            const row = rowState(settings, fields, { pendingText: 'Not sent' });
            const statusColor = row.status === 'unsaved' ? 'primary' : row.status ? 'success' : undefined;
            return (
              <Paper
                key={label}
                elevation={0}
                sx={{
                  p: 2,
                  borderRadius: '12px',
                  bgcolor: row.style.background || 'var(--md-surface-low)',
                }}
              >
                {inline ? (
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                    <Typography variant="body2" sx={{ fontWeight: 500, display: 'flex', alignItems: 'center', minWidth: 0 }}>
                      <span>{label}</span>
                      {ROW_HELP[label] && <HelpTip of={ROW_HELP[label]} />}
                    </Typography>
                    <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexShrink: 0 }}>
                      {row.status && <Chip size="small" color={statusColor} label={row.status === 'unsaved' ? 'Unsaved' : row.status} />}
                      {render(fields)}
                    </Stack>
                  </Stack>
                ) : (
                  <Stack spacing={0.75}>
                    <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                      <Typography variant="body2" sx={{ fontWeight: 500, display: 'flex', alignItems: 'center' }}>
                        {label}{ROW_HELP[label] && <HelpTip of={ROW_HELP[label]} />}
                      </Typography>
                      {row.status && <Chip size="small" color={statusColor} label={row.status === 'unsaved' ? 'Unsaved' : row.status} />}
                    </Stack>
                    {render(fields)}
                  </Stack>
                )}
              </Paper>
            );
          })}
        </Stack>
      </GroupPage>
    );
  }
  return (
    <GroupPage settings={settings} group="Anti-Pass Back" title="Anti-Pass Back" help="apb" clearValue={(setting) => CLEAR[setting.key]} intro={intro}>
      <Head cols={['Setting', 'Value', 'Status']} />
      <TableBody>
        {rows.map(({ label, fields, render }) => {
          if (!allDefined(fields)) return null;
          const row = rowState(settings, fields, { pendingText: 'saved, not sent' });
          return (
            <TableRow key={label} sx={{ backgroundColor: row.style.background }}>
              <TableCell>{label}{ROW_HELP[label] && <HelpTip of={ROW_HELP[label]} />}</TableCell>
              <TableCell>{render(fields)}</TableCell>
              <TableCell><Typography variant="caption" color="text.secondary">{row.status}</Typography></TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </GroupPage>
  );
}
