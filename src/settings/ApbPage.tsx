import { useId, type ReactNode } from 'react';
import { Switch } from 'material/react';
import { Choice } from '../panes/fields.tsx';
import type { GatePrefs, GateSettingRow } from '../types.ts';
import { useGateCapabilities, type GateApi } from '../api.ts';
import { relayLabel } from '../format.ts';
import {
  clearScopedRelaySetting,
  collectPageDormancyNotes,
  MAX_APB_RELAYS,
  parseApbRelays,
} from '../lib/dormancy-draft.ts';
import { setWeekday } from '../lib/prefs-forms.ts';
import { HelpTip } from '../HelpTip.tsx';
import { usePhone } from '../phone.ts';
import {
  Inline,
  NativeField,
  Stack,
  StatusChip,
  Surface,
  TableBody,
  TableCell,
  TableRow,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';
import { DormantValuesNote } from './DormantValuesNote.tsx';
import {
  cardTintStyle,
  GroupPage,
  Head,
  rowState,
  TimeBox,
  TogglePill,
  UnreadableValueNote,
  WeekdayRow,
} from './GroupPage.tsx';
import { useGateSettings, type GateSettings } from './useGateSettings.ts';

/** Values Clear resets shown, active APB fields back to unset. */
const CLEAR: Record<string, string> = {
  apbMode: 'Off',
  apbRelaysIn: '',
  apbRelaysOut: '',
  apbCounterEvery: 'Off',
  apbCounterReset: '',
  apbResyncAll: 'No',
  apbResyncList: '',
  apbScheduleEnabled: 'No',
  apbScheduleDays: '0000000',
  apbScheduleTime: '',
};
const APB_KEYS = Object.keys(CLEAR);

/** Returns true only when `apbMode` is actively enabled (treats `''`, `'Off'`, and raw zero `'? (0x0)'` as off). */
export function isApbModeOn(value: string): boolean {
  return value !== '' && value !== 'Off' && value !== '? (0x0)';
}

/** Explains non-zero unrecognized raw `apbMode` bytes without claiming they are treated as off. */
export function apbRawModeNote(modeValue: string): string | null {
  if (!modeValue.startsWith('? (') || modeValue === '? (0x0)') return null;
  return `Anti-Pass Back mode holds unrecognized raw value ${modeValue}; it is kept as stored until you choose a standard mode.`;
}

/**
 * Re-Sync List is a sibling child of `apbMode` (never gated by `apbResyncAll`).
 * Shown whenever APB is on, or when a stored/edited list value is present.
 */
export function shouldShowApbResyncList(
  apbOn: boolean,
  listValue: string,
  hasListEdit: boolean,
): boolean {
  return apbOn || listValue.trim() !== '' || hasListEdit;
}

/**
 * Codec-accurate scoped Clear for Anti-Pass Back (`R-12`):
 * - Bases eligibility strictly on parent activation switches (`apbOn`, `counterOn`, `schedOn`), never draft visibility.
 * - Uses `clearScopedRelaySetting` on `apbRelaysIn`/`apbRelaysOut` so hidden/unavailable relays and raw `'? ('` bytes stay intact.
 * - Leaves unrecognized raw `apbMode` bytes (`? (...)`) untouched.
 */
export function apbClearValue(
  setting: GateSettingRow,
  currentValue: string,
  opts: {
    apbOn: boolean;
    counterOn: boolean;
    schedOn: boolean;
    availableRelays: ReadonlySet<number>;
  },
): string | undefined {
  if (!setting.editable) return undefined;
  if (setting.key === 'apbMode') {
    return opts.apbOn && !currentValue.startsWith('? (') ? CLEAR.apbMode : undefined;
  }
  if (!opts.apbOn) return undefined;
  if (setting.key === 'apbRelaysIn' || setting.key === 'apbRelaysOut') {
    return clearScopedRelaySetting(setting.key, currentValue, opts.availableRelays);
  }
  if (setting.key === 'apbCounterReset') {
    return opts.counterOn ? CLEAR.apbCounterReset : undefined;
  }
  if (setting.key === 'apbScheduleDays' || setting.key === 'apbScheduleTime') {
    return opts.schedOn ? CLEAR[setting.key] : undefined;
  }
  return CLEAR[setting.key];
}
/** "?" tip of each row (a key in HELP). */
const ROW_HELP: Record<string, string> = {
  'True Anti Passback': 'apbMode',
  'Relays In': 'apbRelays',
  'Relays Out': 'apbRelays',
  'Record Facility Counter Every': 'apbCounter',
  'Reset Facility Counter to': 'apbCounter',
  'Re-Sync': 'apbResync',
  'Enable Scheduled Re-Sync All': 'apbResync',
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
  return (
    <Choice
      value={value}
      ariaLabel={ariaLabel}
      options={options.includes(value) ? options : [...options, value]}
      onChange={onChange}
    />
  );
}

interface RelayPicksProps {
  settings: GateSettings;
  setting: GateSettingRow;
  name: (relay: number) => string;
  shown: number[];
}

/**
 * In/Out relays: checkboxes for the shown relays; hidden relays already set are kept. At most 10 in total.
 * An unreadable stored list shows as text with nothing selected, and picking a relay replaces it.
 *
 * @param props - Component props.
 * @param props.settings - Settings map or configuration.
 * @param props.setting - Setting.
 * @param props.name - Display name or filename.
 * @param props.shown - Shown.
 * @returns Rendered React element.
 */
function RelayPicks({ settings, setting, name, shown }: RelayPicksProps) {
  const cur = settings.current(setting);
  const unreadable = cur.startsWith('? (');
  const noteId = useId();
  const on = new Set(parseApbRelays(cur));
  const set = (relay: number, picked: boolean) => {
    on.delete(relay);
    if (picked) on.add(relay);
    settings.edit(setting, [...on].sort((a, b) => a - b).join(','));
  };
  return (
    <Inline
      gap={6}
      wrap
      role="group"
      aria-label={setting.name}
      aria-describedby={unreadable ? noteId : undefined}
    >
      {shown.map((relay) => {
        const active = on.has(relay);
        const label = name(relay);
        return (
          <TogglePill
            key={relay}
            label={label}
            ariaLabel={`Relay ${label}`}
            active={active}
            disabled={!active && on.size >= MAX_APB_RELAYS}
            onToggle={(checked) => set(relay, checked)}
          />
        );
      })}
      {unreadable && <UnreadableValueNote id={noteId} value={cur} />}
    </Inline>
  );
}

interface ResyncProps {
  settings: GateSettings;
  all: GateSettingRow;
  list: GateSettingRow;
  apbOn: boolean;
}

/**
 * Re-Sync: sibling controls under Anti-Pass Back mode — Re-Sync All and a list of up to 5 device numbers.
 *
 * @param props - Component props.
 * @param props.settings - Settings map or configuration.
 * @param props.all - All.
 * @param props.list - List of input items.
 * @param props.apbOn - Whether Anti-Pass Back mode is active.
 * @returns Rendered React element.
 */
function Resync({ settings, all, list, apbOn }: ResyncProps) {
  const pageDisabled = usePageDisabled();
  const enabled = settings.current(all) === 'Yes';
  const cur = settings.current(list);
  const showList = shouldShowApbResyncList(apbOn, cur, list.key in settings.edits);
  const unreadable = cur.startsWith('? (');
  const slots = unreadable ? [] : cur.split(',');
  const noteId = useId();
  return (
    <Stack gap={10}>
      <Inline gap={8} align="center" justify="space-between">
        <Typography variant="bodyMedium" tone="muted">
          Clear in/out state on all devices
        </Typography>
        <Switch
          checked={enabled}
          disabled={pageDisabled}
          aria-label="Re-Sync All Devices"
          onChange={(event) => {
            const on = event.detail.checked;
            settings.edit(all, on ? 'Yes' : 'No');
          }}
        />
      </Inline>
      {showList && (
        <Stack gap={6}>
          <Typography variant="labelMedium" tone="muted" style={{ fontWeight: 500 }}>
            Re-Sync List (up to 5 device IDs)
          </Typography>
          <Inline
            gap={8}
            wrap
            role="group"
            aria-label="Re-Sync List"
            aria-describedby={unreadable ? noteId : undefined}
          >
            {Array.from({ length: 5 }, (_, i) => (
              <NativeField
                key={i}
                type="number"
                min={1}
                max={65535}
                value={slots[i] ?? ''}
                disabled={pageDisabled || undefined}
                aria-label={`Re-Sync device ${i + 1}`}
                wrapperStyle={{ width: '9ch' }}
                style={{ fontVariantNumeric: 'tabular-nums' }}
                onChange={(event) => {
                  const next = Array.from({ length: 5 }, (__, j) => slots[j] ?? '');
                  next[i] = event.target.value.trim();
                  const joined = next.some(Boolean) ? next.join(',') : '';
                  settings.edit(list, joined);
                }}
              />
            ))}
          </Inline>
          {unreadable && <UnreadableValueNote id={noteId} value={cur} />}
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
  prefs?: GatePrefs;
}

/**
 * Anti-Pass Back (names.bin block 20): mode, In/Out relays, facility counter, one-time re-sync and the scheduled
 * Re-Sync All.
 *
 * @param props - Component props.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.relayLabels - Relay labels.
 * @param [props.prefs] - Gate preferences (used for Tracker relay availability).
 * @returns Rendered React element.
 */
export function ApbPage({ gapi, relayLabels, prefs }: ApbPageProps) {
  const settings = useGateSettings(gapi);
  const shown = settings.openableRelays;
  const capabilities = useGateCapabilities();
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const name = (relay: number) => relayLabel(relayLabels, relay);
  const modeField = settings.field('apbMode');
  const modeValue = modeField ? settings.current(modeField) : '';
  const apbOn = isApbModeOn(modeValue);
  const counterEveryField = settings.field('apbCounterEvery');
  const counterEveryValue = counterEveryField ? settings.current(counterEveryField) : 'Off';
  const counterOn = counterEveryValue !== '' && counterEveryValue !== 'Off';
  const schedEnabledField = settings.field('apbScheduleEnabled');
  const schedTimeField = settings.field('apbScheduleTime');
  const schedDaysField = settings.field('apbScheduleDays');
  const schedOn = Boolean(schedEnabledField && settings.current(schedEnabledField) === 'Yes');
  const shownRelays = new Set(shown);
  const clearValue = (setting: GateSettingRow, currentValue: string) =>
    apbClearValue(setting, currentValue, {
      apbOn,
      counterOn,
      schedOn,
      availableRelays: shownRelays,
    });
  const apbNotes = collectPageDormancyNotes(settings, capabilities, prefs, APB_KEYS);
  const rawModeNote = apbRawModeNote(modeValue);
  const notice = <DormantValuesNote notes={apbNotes} message={rawModeNote} />;

  const allRows: ApbRowConfig[] = [
    {
      label: 'True Anti Passback',
      fields: [modeField],
      render: ([setting]) =>
        setting ? (
          <GateChoice
            value={settings.current(setting)}
            ariaLabel="True Anti Passback"
            options={['Off', 'Passive', 'Active', 'Trap']}
            onChange={(value) => settings.edit(setting, value)}
          />
        ) : null,
      inline: true,
      visible: true,
    },
    {
      label: 'Relays In',
      fields: [settings.field('apbRelaysIn')],
      render: ([setting]) =>
        setting ? (
          <RelayPicks settings={settings} setting={setting} name={name} shown={shown} />
        ) : null,
      inline: false,
      visible: apbOn,
    },
    {
      label: 'Relays Out',
      fields: [settings.field('apbRelaysOut')],
      render: ([setting]) =>
        setting ? (
          <RelayPicks settings={settings} setting={setting} name={name} shown={shown} />
        ) : null,
      inline: false,
      visible: apbOn,
    },
    {
      label: 'Record Facility Counter Every',
      fields: [settings.field('apbCounterEvery')],
      render: ([setting]) =>
        setting ? (
          <GateChoice
            value={settings.current(setting)}
            ariaLabel="Record Facility Counter Every"
            options={['Off', '15 Mins', '30 Mins', 'Hour']}
            onChange={(value) => settings.edit(setting, value)}
          />
        ) : null,
      inline: true,
      visible: apbOn,
    },
    {
      label: 'Reset Facility Counter to',
      fields: [settings.field('apbCounterReset')],
      render: ([setting]) =>
        setting ? (
          <NativeField
            type="number"
            min={0}
            max={65535}
            value={settings.current(setting)}
            disabled={pageDisabled || undefined}
            aria-label="Reset Facility Counter to"
            wrapperStyle={{ width: '10ch' }}
            style={{ fontVariantNumeric: 'tabular-nums' }}
            onChange={(event) => settings.edit(setting, event.target.value.trim())}
          />
        ) : null,
      inline: true,
      visible: apbOn,
    },
    {
      label: 'Re-Sync',
      fields: [settings.field('apbResyncAll'), settings.field('apbResyncList')],
      render: ([a, setting]) =>
        a && setting ? <Resync settings={settings} all={a} list={setting} apbOn={apbOn} /> : null,
      inline: false,
      visible: apbOn,
    },
    {
      label: 'Enable Scheduled Re-Sync All',
      fields: [schedEnabledField, schedTimeField, schedDaysField],
      render: ([en, tm, dy]) =>
        en && tm && dy ? (
          <Stack gap={10}>
            <Inline gap={8} align="center" justify="space-between">
              <Typography variant="bodyMedium" tone="muted">
                Automatically re-sync all devices on a recurring schedule
              </Typography>
              <Switch
                checked={settings.current(en) === 'Yes'}
                disabled={pageDisabled}
                aria-label="Enable Scheduled Re-Sync All"
                onChange={(event) => settings.edit(en, event.detail.checked ? 'Yes' : 'No')}
              />
            </Inline>
            {(schedOn || tm.key in settings.edits || dy.key in settings.edits) && (
              <Stack gap={10}>
                <TimeBox
                  label="Re-Sync time"
                  fullWidth
                  value={settings.current(tm)}
                  ariaLabel="Scheduled Re-Sync All time"
                  onChange={(value) => settings.edit(tm, value)}
                />
                <WeekdayRow
                  bits={settings.current(dy)}
                  labelPrefix="Re-Sync"
                  onToggle={(i, on) => settings.edit(dy, setWeekday(settings.current(dy), i, on))}
                />
              </Stack>
            )}
          </Stack>
        ) : null,
      inline: false,
      visible: apbOn,
    },
  ];
  // Rows with an unsaved change stay visible while APB is off, so Save never sends a hidden value.
  const rows = allRows.filter(
    (entry) => entry.visible || entry.fields.some((field) => field && field.key in settings.edits),
  );
  const clearConfirm = {
    title: 'Clear active Anti-Pass Back settings?',
    body: 'Clear resets settings shown under active switches back to unset while keeping hidden values, unavailable relays, and settings under switched-off options unchanged.',
  };
  const intro =
    'Set the anti-pass back mode, In/Out relays (up to 10 each), facility counter, one-time re-sync functions and the scheduled Re-Sync All. Anti-pass back applies only to cards in security levels 02–27; levels 01, 28, 29 and 30 are never limited by it. Clear resets settings shown under active switches back to unset while keeping hidden values and settings under switched-off options unchanged. Edits go to the working copy (blue = unsaved, green = saved but not sent to the gate).';
  if (phone) {
    return (
      <GroupPage
        settings={settings}
        group="Anti-Pass Back"
        title="Anti-Pass Back"
        help="apb"
        bare
        notice={notice}
        clearValue={clearValue}
        clearConfirm={clearConfirm}
        intro={intro}
      >
        <Stack gap={10} style={{ width: '100%' }}>
          {rows.map(({ label, fields, render, inline }) => {
            if (!allDefined(fields)) return null;
            const row = rowState(settings, fields, { pendingText: 'Not sent' });
            const statusTone =
              row.status === 'unsaved' ? 'primary' : row.status ? 'success' : 'neutral';
            return (
              <Surface
                key={label}
                level={1}
                pad={16}
                radius="card"
                style={cardTintStyle(row.style.background)}
              >
                {inline ? (
                  <Inline gap={8} align="center" justify="space-between">
                    <Typography
                      variant="bodyMedium"
                      as="div"
                      style={{
                        fontWeight: 500,
                        display: 'flex',
                        alignItems: 'center',
                        minWidth: 0,
                      }}
                    >
                      <span>{label}</span>
                      {ROW_HELP[label] && <HelpTip of={ROW_HELP[label]} />}
                    </Typography>
                    <Inline gap={6} align="center" style={{ flexShrink: 0 }}>
                      {row.status && (
                        <StatusChip
                          size="sm"
                          tone={statusTone}
                          label={row.status === 'unsaved' ? 'Unsaved' : row.status}
                        />
                      )}
                      {render(fields)}
                    </Inline>
                  </Inline>
                ) : (
                  <Stack gap={6}>
                    <Inline gap={8} align="center" justify="space-between">
                      <Typography
                        variant="bodyMedium"
                        as="div"
                        style={{ fontWeight: 500, display: 'flex', alignItems: 'center' }}
                      >
                        <span>{label}</span>
                        {ROW_HELP[label] && <HelpTip of={ROW_HELP[label]} />}
                      </Typography>
                      {row.status && (
                        <StatusChip
                          size="sm"
                          tone={statusTone}
                          label={row.status === 'unsaved' ? 'Unsaved' : row.status}
                        />
                      )}
                    </Inline>
                    {render(fields)}
                  </Stack>
                )}
              </Surface>
            );
          })}
        </Stack>
      </GroupPage>
    );
  }
  return (
    <GroupPage
      settings={settings}
      group="Anti-Pass Back"
      title="Anti-Pass Back"
      help="apb"
      notice={notice}
      clearValue={clearValue}
      clearConfirm={clearConfirm}
      intro={intro}
    >
      <Head cols={['Setting', 'Value', 'Status']} />
      <TableBody>
        {rows.map(({ label, fields, render }) => {
          if (!allDefined(fields)) return null;
          const row = rowState(settings, fields, { pendingText: 'saved, not sent' });
          return (
            <TableRow key={label} style={{ backgroundColor: row.style.background }}>
              <TableCell label="Setting">
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                  <span>{label}</span>
                  {ROW_HELP[label] && <HelpTip of={ROW_HELP[label]} />}
                </span>
              </TableCell>
              <TableCell label="Value">{render(fields)}</TableCell>
              <TableCell label="Status">
                <Typography variant="labelMedium" tone="muted">
                  {row.status}
                </Typography>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </GroupPage>
  );
}
