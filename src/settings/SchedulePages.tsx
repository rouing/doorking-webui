import { useState } from 'react';
import { Select, SelectOption, TextField } from 'material/react';
import type { GatePrefs, GateSettingRow } from '../types.ts';
import { useGateCapabilities, type GateApi } from '../api.ts';
import { relayLabel } from '../format.ts';
import {
  clearScopedRelaySetting,
  collectPageDormancyNotes,
  withCommandRelays,
} from '../lib/dormancy-draft.ts';
import { isSecurityRelayMask, setSecurityRelay, setWeekday } from '../lib/prefs-forms.ts';
import { MobileFilterChip } from '../panes/MobilePrimitives.tsx';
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
  Box,
  cardTintStyle,
  CLEAR_NOTE,
  GroupPage,
  Head,
  rowState,
  setBit,
  settingStatusPill,
  TimeBox,
  UnreadableValueNote,
  WeekdayRow,
} from './GroupPage.tsx';
import { useGateSettings } from './useGateSettings.ts';
import { HOL_FOR_SL } from './ListPages.tsx';

const EDITS_NOTE = 'Edits go to the working copy (use Gate → Save to working copy).';

/**
 * The shown relays as ranges, e.g. "0–2" or "0–10".
 *
 * @param relays - `number[]` value.
 * @returns Computed result.
 */
const relayRanges = (relays: number[]) => {
  const text = relays
    .reduce<number[][]>((ranges, relay) => {
      const last = ranges[ranges.length - 1];
      if (last && last[1] !== undefined && relay === last[1] + 1) {
        last[1] = relay;
        return ranges;
      }
      ranges.push([relay, relay]);
      return ranges;
    }, [])
    .map(([a, b]) => (a === b ? String(a) : `${a}–${b}`))
    .join(', ');
  return text && ` (${text})`;
};

/**
 * Codec-accurate scoped Clear for Hold Open (`R-12`): clears schedule begin/end/days and only
 * available `holdOpenRelay*` keys, leaving unavailable expansion relays untouched.
 */
export function holdOpenClearValue(
  setting: GateSettingRow,
  currentValue: string,
  availableRelays: ReadonlySet<number>,
): string | undefined {
  if (!setting.editable) return undefined;
  if (setting.key.endsWith('Begin') || setting.key.endsWith('End')) return '';
  if (setting.key.endsWith('Days')) return '';
  return clearScopedRelaySetting(setting.key, currentValue, availableRelays);
}

/**
 * Codec-accurate scoped Clear for Security Levels (`R-12`):
 * - Scoped strictly to the rendered time zones (`tz1..4`) of the selected `level`.
 * - Uses `clearScopedRelaySetting` on `sec*tz*Relays` position masks so dormant relay bits stay intact.
 * - Leaves `sec*tz*Floors` untouched whenever `showFloors === false` (even if edited).
 */
export function securityClearValue(
  setting: GateSettingRow,
  currentValue: string,
  opts: {
    level: number | undefined;
    showFloors: boolean;
    availableRelays: ReadonlySet<number>;
  },
): string | undefined {
  if (!setting.editable || opts.level === undefined) return undefined;
  const match = /^sec(\d+)tz([1-4])(Begin|End|Days|Relays|Floors)$/.exec(setting.key);
  if (!match || Number(match[1]) !== opts.level) return undefined;
  const field = match[3];
  if (field === 'Begin' || field === 'End' || field === 'Days') return '';
  if (field === 'Relays') {
    return clearScopedRelaySetting(setting.key, currentValue, opts.availableRelays);
  }
  if (field === 'Floors') return opts.showFloors ? '' : undefined;
  return undefined;
}

/**
 * Plain-English `"hidden on this page"` hint for stored `sec*tz*Floors` values when `Floors`
 * is turned off in Gate configuration (page-only visibility, not board dormancy).
 */
export function hiddenSecurityFloorsHint(
  fields: readonly GateSettingRow[],
  current: (row: GateSettingRow) => string,
  showFloors: boolean,
): string | null {
  if (showFloors) return null;
  const count = fields.filter(
    (row) => /^sec\d+tz\d+Floors$/.test(row.key) && !row.secret && current(row).trim() !== '',
  ).length;
  if (count === 0) return null;
  const noun = count === 1 ? 'floor assignment is' : 'floor assignments are';
  return `${count} stored ${noun} hidden on this page because Floors is turned off in Gate configuration. Stored values are kept.`;
}

interface HoldOpenPageProps {
  gapi: GateApi;
  relayLabels?: Record<string, string | undefined>;
  prefs?: GatePrefs;
}

/**
 * Hold Open: begin/end times and days per row (7 rows + Holiday), and which relays each row holds open. The relay
 * columns are stored per relay as one flag per row.
 *
 * @param props - Component props.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param [props.relayLabels] - Configured relay labels.
 * @param [props.prefs] - Gate preferences (used for Tracker relay availability).
 * @returns Rendered React element.
 */
export function HoldOpenPage({ gapi, relayLabels, prefs }: HoldOpenPageProps) {
  const capabilities = useGateCapabilities();
  const settings = useGateSettings(gapi);
  const shown = settings.openableRelays;
  const relays = shown.map((relay) => settings.field(`holdOpenRelay${relay}`));
  const shownRelays = new Set(shown);
  const boardFields = settings.reply?.fields ?? settings.fields;
  const holdOpenKeys = boardFields
    .filter((setting) => setting.group === 'Hold Open' || /^holdOpenRelay\d+$/.test(setting.key))
    .map((setting) => setting.key);
  const holdOpenNotes = collectPageDormancyNotes(settings, capabilities, prefs, holdOpenKeys);
  return (
    <GroupPage
      settings={settings}
      group="Hold Open"
      title="Hold Open"
      help="holdOpen"
      bare
      notice={<DormantValuesNote notes={holdOpenNotes} />}
      clearValue={(setting, cur) => holdOpenClearValue(setting, cur, shownRelays)}
      intro={`Set begin/end times and days for each schedule row (7 rows + the Holiday row), and which relays${relayRanges(shown)} it holds open. Leave a row's times blank to disable it. ${CLEAR_NOTE} ${EDITS_NOTE}`}
    >
      <Stack gap={10} style={{ width: '100%', maxWidth: 680 }}>
        {['1', '2', '3', '4', '5', '6', '7', 'Hol'].map((label, rowIndex) => {
          const begin = settings.field(`holdOpen${label}Begin`);
          const end = settings.field(`holdOpen${label}End`);
          const days = settings.field(`holdOpen${label}Days`);
          if (!begin || !end || !days) return null;
          const relayEdited = relays.some(
            (relay) => relay && settings.current(relay)[rowIndex] !== relay.value[rowIndex],
          );
          const relayPending = relays.some(
            (relay) => relay && relay.value[rowIndex] !== relay.gate[rowIndex],
          );
          const own = [begin, end, days];
          const edited = own.some((setting) => setting.key in settings.edits) || relayEdited;
          const pending = own.some((setting) => setting.value !== setting.gate) || relayPending;
          const row = rowState(settings, own, { edited, pending, pendingText: 'Not sent' });
          const curBegin = settings.current(begin);
          const curEnd = settings.current(end);
          const curDays = settings.current(days);
          const active = Boolean(curBegin || curEnd);
          const pill = settingStatusPill({ edited, pending, active });
          return (
            <Surface
              key={label}
              level={1}
              pad={16}
              radius="card"
              style={{
                width: '100%',
                boxSizing: 'border-box',
                ...cardTintStyle(row.style.background),
              }}
            >
              <Stack gap={10}>
                <Inline align="center" justify="space-between">
                  <StatusChip
                    size="sm"
                    tone={active ? 'primary' : 'neutral'}
                    label={label === 'Hol' ? 'HOL' : `Row #${label}`}
                  />
                  <StatusChip size="sm" tone={pill.tone} label={pill.label} />
                </Inline>
                <Inline gap={8} align="center">
                  <TimeBox
                    label="Start"
                    fullWidth
                    value={curBegin}
                    ariaLabel={`Row ${label} start time`}
                    onChange={(value) => settings.edit(begin, value)}
                  />
                  <TimeBox
                    label="End"
                    fullWidth
                    value={curEnd}
                    ariaLabel={`Row ${label} end time`}
                    onChange={(value) => settings.edit(end, value)}
                  />
                </Inline>
                <WeekdayRow
                  bits={curDays}
                  labelPrefix={`Row ${label}`}
                  onToggle={(day, on) => settings.edit(days, setWeekday(curDays, day, on))}
                />
                <Inline gap={6} align="center" wrap>
                  <Typography
                    variant="labelMedium"
                    tone="muted"
                    as="span"
                    style={{ fontWeight: 500, marginRight: 2 }}
                  >
                    Relays
                  </Typography>
                  {relays.map(
                    (relay, i) =>
                      relay &&
                      shown[i] !== undefined && (
                        <MobileFilterChip
                          key={i}
                          label={relayLabel(relayLabels, shown[i])}
                          selected={settings.current(relay)[rowIndex] === '1'}
                          showCheck
                          onClick={() =>
                            settings.edit(
                              relay,
                              setBit(
                                settings.current(relay),
                                rowIndex,
                                settings.current(relay)[rowIndex] !== '1',
                              ),
                            )
                          }
                        />
                      ),
                  )}
                </Inline>
              </Stack>
            </Surface>
          );
        })}
      </Stack>
    </GroupPage>
  );
}

interface ElevatorPageProps {
  gapi: GateApi;
}

/**
 * Elevator Reference table (DoorKing manual 4.3): for each of the 8 references (ER1-ER8), which elevators (1-8) a
 * visitor may use and how long the resident's floor button stays active, in seconds. A resident's Elevator
 * reference picks the row.
 *
 * @param props - Component props.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @returns Rendered React element.
 */
export function ElevatorPage({ gapi }: ElevatorPageProps) {
  const pageDisabled = usePageDisabled();
  const settings = useGateSettings(gapi);
  return (
    <GroupPage
      settings={settings}
      group="Elevator"
      title="Elevator Reference"
      help="elevatorReference"
      clearValue={(setting) => (setting.key.endsWith('Elevators') ? '00000000' : '')}
      intro={`When a resident lets a visitor in, the visitor can use only the elevators checked in the resident's Elevator reference row, and only the resident's floor button works, for the time set here (seconds, counted once the elevator reaches the ground floor). ${CLEAR_NOTE} ${EDITS_NOTE}`}
    >
      <Head
        cols={[
          'Reference',
          ...Array.from({ length: 8 }, (_, elevator) => String(elevator + 1)),
          'Floor button (s)',
          'Status',
        ]}
      />
      <TableBody>
        {Array.from({ length: 8 }, (_, i) => i + 1).map((reference) => {
          const elevs = settings.field(`elevator${reference}Elevators`);
          const time = settings.field(`elevator${reference}Time`);
          if (!elevs || !time) return null;
          const row = rowState(settings, [elevs, time]);
          return (
            <TableRow key={reference} style={{ backgroundColor: row.style.background }}>
              <TableCell header scope="row">
                ER{reference}
              </TableCell>
              {Array.from({ length: 8 }, (_, elevator) => (
                <TableCell key={elevator} label={String(elevator + 1)}>
                  <Box
                    checked={settings.current(elevs)[elevator] === '1'}
                    ariaLabel={`ER${reference} elevator ${elevator + 1}`}
                    onChange={(on) =>
                      settings.edit(elevs, setBit(settings.current(elevs), elevator, on))
                    }
                  />
                </TableCell>
              ))}
              <TableCell label="Floor button (s)">
                <NativeField
                  type="number"
                  min={0}
                  max={254}
                  value={settings.current(time)}
                  disabled={pageDisabled || undefined}
                  aria-label={`ER${reference} floor button seconds`}
                  wrapperStyle={{ width: '9ch' }}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                  onChange={(event) => settings.edit(time, event.target.value.trim())}
                />
              </TableCell>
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

interface RelayElevatorPageProps {
  gapi: GateApi;
  prefs: GatePrefs;
}

/**
 * Relay / Elevator table: which elevators (1-8) each relay controls. Relays 0-2, plus 3-10 / 11-18 with the Tracker
 * boxes; hidden relays are left as they are.
 *
 * @param props - Component props.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.prefs - Gate-scoped preferences object.
 * @returns Rendered React element.
 */
export function RelayElevatorPage({ gapi, prefs }: RelayElevatorPageProps) {
  const capabilities = useGateCapabilities();
  const settings = useGateSettings(gapi);
  const relays = withCommandRelays(settings.openableRelays);
  const shownRelays = new Set(relays);
  const boardFields = settings.reply?.fields ?? settings.fields;
  const relayElevKeys = boardFields
    .filter(
      (setting) => setting.group === 'Relay Elevator' || /^relay\d+Elevators$/.test(setting.key),
    )
    .map((setting) => setting.key);
  const relayElevNotes = collectPageDormancyNotes(settings, capabilities, prefs, relayElevKeys);
  return (
    <GroupPage
      settings={settings}
      group="Relay Elevator"
      title="Relay / Elevator"
      help="relayElevator"
      notice={<DormantValuesNote notes={relayElevNotes} />}
      clearValue={(setting) => {
        const match = /^relay(\d+)Elevators$/.exec(setting.key);
        return match && setting.editable && shownRelays.has(Number(match[1]))
          ? '00000000'
          : undefined;
      }}
      intro={`Check which elevators (1–8) each relay controls. Relays 3–18 show when their Tracker box is ticked on the Relays page. ${CLEAR_NOTE} ${EDITS_NOTE}`}
    >
      <Head
        cols={[
          'Relay',
          ...Array.from({ length: 8 }, (_, elevator) => String(elevator + 1)),
          'Status',
        ]}
      />
      <TableBody>
        {relays.map((relay) => {
          const elevs = settings.field(`relay${relay}Elevators`);
          if (!elevs) return null;
          const row = rowState(settings, [elevs]);
          const relayName = prefs.relayLabels?.[String(relay)];
          return (
            <TableRow key={relay} style={{ backgroundColor: row.style.background }}>
              <TableCell header scope="row">
                {`Relay ${relay}${relayName && relayName !== `Relay ${relay}` ? ` (${relayName})` : ''}`}
              </TableCell>
              {Array.from({ length: 8 }, (_, elevator) => (
                <TableCell key={elevator} label={String(elevator + 1)}>
                  <Box
                    checked={settings.current(elevs)[elevator] === '1'}
                    ariaLabel={`Relay ${relay} elevator ${elevator + 1}`}
                    onChange={(on) =>
                      settings.edit(elevs, setBit(settings.current(elevs), elevator, on))
                    }
                  />
                </TableCell>
              ))}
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

interface SecurityPageProps {
  gapi: GateApi;
  floors: boolean;
  relayLabels?: Record<string, string | undefined>;
  prefs?: GatePrefs;
}

/**
 * Security Levels: per level (02-30), each of its 4 time zones' begin/end times, days, relays and floors (the
 * Floors column only when the gate's Floors feature is on). With Holidays for Security Levels on (working copy),
 * TZ4 is the Holiday time zone and shows as HOL, as in DoorKing32.
 *
 * @param props - Component props.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.floors - Floors.
 * @param [props.relayLabels] - Configured relay labels.
 * @param [props.prefs] - Gate preferences (used for Tracker relay availability).
 * @returns Rendered React element.
 */
export function SecurityPage({ gapi, floors: showFloors, relayLabels, prefs }: SecurityPageProps) {
  const phone = usePhone();
  const pageDisabled = usePageDisabled();
  const capabilities = useGateCapabilities();
  const settings = useGateSettings(gapi);
  const shown = settings.openableRelays;
  const holForSlRow = settings.field(HOL_FOR_SL);
  const hol = holForSlRow ? settings.current(holForSlRow) === 'Yes' : false;
  const shownRelays = new Set(shown);
  const boardFields = settings.reply?.fields ?? settings.fields;
  const securityKeys = boardFields
    .filter((setting) => setting.group === 'Security' || /^sec\d+tz\d+/.test(setting.key))
    .map((setting) => setting.key);
  const securityNotes = collectPageDormancyNotes(settings, capabilities, prefs, securityKeys);
  const floorsHint = hiddenSecurityFloorsHint(boardFields, settings.current, showFloors);
  const notice =
    securityNotes.length > 0 || floorsHint ? (
      <Stack gap={8}>
        <DormantValuesNote notes={securityNotes} />
        <DormantValuesNote title="Hidden on this page" message={floorsHint} />
      </Stack>
    ) : null;
  const levels = [
    ...new Set(
      settings.fields
        .filter((setting) => setting.group === 'Security')
        .flatMap((setting) => {
          const match = /^sec(\d+)tz/.exec(setting.key);
          return match ? [Number(match[1])] : [];
        }),
    ),
  ].sort((a, b) => a - b);
  const [picked, setPicked] = useState(2);
  const level = levels.includes(picked) ? picked : levels[0];
  const levelLabel = (lvl: number) => {
    const active = [1, 2, 3, 4].filter((tz) => {
      const b = settings.field(`sec${lvl}tz${tz}Begin`);
      const e = settings.field(`sec${lvl}tz${tz}End`);
      return Boolean((b && settings.current(b)) || (e && settings.current(e)));
    }).length;
    const num = String(lvl).padStart(2, '0');
    return active > 0 ? `Level ${num} · ${active} active` : `Level ${num}`;
  };
  const picker = levels.length > 0 && (
    <Select
      variant="filled"
      density={phone ? 'default' : 'compact'}
      value={String(level)}
      disabled={pageDisabled}
      ariaLabel="Security level"
      style={{ width: '100%', maxWidth: 680 }}
      onChange={(event) => setPicked(Number(event.detail.value))}
    >
      {levels.map((lvl) => (
        <SelectOption key={lvl} value={String(lvl)} label={levelLabel(lvl)} />
      ))}
    </Select>
  );
  return (
    <GroupPage
      settings={settings}
      group="Security"
      title="Security Levels"
      help="security"
      bare
      notice={notice}
      clearValue={(setting, cur) =>
        securityClearValue(setting, cur, { level, showFloors, availableRelays: shownRelays })
      }
      clearConfirm={
        level !== undefined
          ? {
              title: `Clear Level ${String(level).padStart(2, '0')} settings?`,
              body: `Clear resets Level ${String(level).padStart(2, '0')}'s shown settings back to unset while keeping other levels, unavailable relays, and hidden floors unchanged.`,
            }
          : undefined
      }
      buttons={picker}
      intro={`Pick a level (02–30) and edit each of its 4 time zones: begin/end times, days, ${
        showFloors
          ? `relays${relayRanges(shown)} and floors (comma-separated, 1–64)`
          : `and relays${relayRanges(shown)}`
      }. ${
        hol
          ? 'Holidays for Security Levels is on (Holidays page), so TZ4 is the Holiday time zone (HOL): on a holiday it overrides the other time zones of the level. '
          : ''
      }${EDITS_NOTE}`}
    >
      <Stack gap={10} style={{ width: '100%', maxWidth: 680 }}>
        {[1, 2, 3, 4].map((tz) => {
          const begin = settings.field(`sec${level}tz${tz}Begin`);
          const end = settings.field(`sec${level}tz${tz}End`);
          const days = settings.field(`sec${level}tz${tz}Days`);
          const relays = settings.field(`sec${level}tz${tz}Relays`);
          const floors = settings.field(`sec${level}tz${tz}Floors`);
          if (!begin || !end || !days || !relays || !floors) return null;
          const tzFields = [begin, end, days, relays, floors];
          const edited = tzFields.some((setting) => setting.key in settings.edits);
          const pending = tzFields.some((setting) => setting.value !== setting.gate);
          const row = rowState(settings, tzFields, { edited, pending, pendingText: 'Not sent' });
          const tzLabel = tz === 4 && hol ? 'HOL' : `TZ${tz}`;
          const curBegin = settings.current(begin);
          const curEnd = settings.current(end);
          const curDays = settings.current(days);
          const curRelays = settings.current(relays);
          const relaysUnreadable = curRelays !== '' && !isSecurityRelayMask(curRelays);
          const relaysNoteId = `${relays.key}-unreadable`;
          const active = Boolean(curBegin || curEnd);
          const pill = settingStatusPill({ edited, pending, active });
          return (
            <Surface
              key={tz}
              level={1}
              pad={16}
              radius="card"
              style={{
                width: '100%',
                boxSizing: 'border-box',
                ...cardTintStyle(row.style.background),
              }}
            >
              <Stack gap={10}>
                <Inline align="center" justify="space-between">
                  <StatusChip size="sm" tone={active ? 'primary' : 'neutral'} label={tzLabel} />
                  <StatusChip size="sm" tone={pill.tone} label={pill.label} />
                </Inline>
                <Inline gap={8} align="center">
                  <TimeBox
                    label="Start"
                    fullWidth
                    value={curBegin}
                    ariaLabel={`${tzLabel} start time`}
                    onChange={(value) => settings.edit(begin, value)}
                  />
                  <TimeBox
                    label="End"
                    fullWidth
                    value={curEnd}
                    ariaLabel={`${tzLabel} end time`}
                    onChange={(value) => settings.edit(end, value)}
                  />
                </Inline>
                <WeekdayRow
                  bits={curDays}
                  labelPrefix={tzLabel}
                  onToggle={(day, on) => settings.edit(days, setWeekday(curDays, day, on))}
                />
                <Inline
                  gap={6}
                  align="center"
                  wrap
                  role="group"
                  aria-label={`${tzLabel} relays`}
                  aria-describedby={relaysUnreadable ? relaysNoteId : undefined}
                >
                  <Typography
                    variant="labelMedium"
                    tone="muted"
                    as="span"
                    style={{ fontWeight: 500, marginRight: 2 }}
                  >
                    Relays
                  </Typography>
                  {shown.map((relay) => {
                    const selected = !relaysUnreadable && curRelays[relay] === '1';
                    return (
                      <MobileFilterChip
                        key={relay}
                        label={relayLabel(relayLabels, relay)}
                        selected={selected}
                        showCheck
                        onClick={() =>
                          settings.edit(relays, setSecurityRelay(curRelays, relay, !selected))
                        }
                      />
                    );
                  })}
                  {relaysUnreadable && <UnreadableValueNote id={relaysNoteId} value={curRelays} />}
                  {(showFloors || floors.key in settings.edits) && (
                    <TextField
                      variant="filled"
                      density={phone ? 'default' : 'compact'}
                      placeholder="Floors (e.g. 1,8)"
                      value={settings.current(floors)}
                      disabled={pageDisabled || undefined}
                      ariaLabel={`${tzLabel} floors`}
                      style={{ width: '14ch' }}
                      onInput={(event) => settings.edit(floors, event.detail.value.trim())}
                    />
                  )}
                </Inline>
              </Stack>
            </Surface>
          );
        })}
      </Stack>
    </GroupPage>
  );
}
