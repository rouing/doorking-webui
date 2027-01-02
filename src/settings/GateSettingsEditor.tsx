import { useId, type CSSProperties, type ReactNode } from 'react';
import { Select, SelectOption, Tooltip } from 'material/react';
import type { BoardInfo, GateCapabilities, GateSettingRow } from '../types.ts';
import type { GateApi } from '../api.ts';
import { HelpTip } from '../HelpTip.tsx';
import { collectPageDormancyNotes } from '../lib/dormancy-draft.ts';
import { usePhone } from '../phone.ts';
import {
  Alert,
  DataTable,
  Icon,
  Inline,
  Stack,
  StatusChip,
  Surface,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';
import { EMPTY_OPTION_VALUE } from '../panes/fields.tsx';
import {
  Box,
  filledInputTintStyle,
  INVALID_BG,
  PENDING_BG,
  setBit,
  TogglePill,
  UNSAVED_BG,
} from './GroupPage.tsx';
import { DormantValuesNote } from './DormantValuesNote.tsx';
import { SchemaSettingField } from './SchemaSettingField.tsx';
import { SettingsBar, settingTitle, settingTone } from './SettingsBar.tsx';
import { FieldGrid as SharedFieldGrid } from './settings-primitives.tsx';
import {
  firmwareBanners1812,
  SERIES1812_SETTING_GROUPS,
  toneClashes,
  validateSettingValue1812,
} from './setting-value-1812.ts';
import { useGateSettings, type GateSettings } from './useGateSettings.ts';
import { relayRangeErrorsFor } from './relay-ranges.ts';

/** Relay bitmask settings shown as a checkbox per relay (bit r = relay r). */
const RELAY_BITS: [string, string][] = [
  ['relayPostalSwitch', 'Postal switch'],
  ['relayRotaryDial9', 'Rotary dial 9'],
];

/** Valid tone-open digits (1–9); empty string means off/blank. */
const TONE_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

const RELAY_TONE_COLS: [string, string][] = [
  ['ToneMomentary', 'Momentary'],
  ['ToneHold', 'Hold'],
  ['ToneRelease', 'Release'],
  ['ToneHold1Hr', 'Hold 1 Hr'],
];

const TABLE_CONTAINER_STYLE: CSSProperties = {
  width: 'fit-content',
  maxWidth: '100%',
};

function lockedSettingText(setting: GateSettingRow, current: string): string {
  const stored = setting.dormant?.storedValue;
  return stored ? `${current || '0'} (stored: ${stored})` : current || '—';
}

function lockedRelayNote(reason: string | undefined, note: string | undefined): string {
  if (reason && note && reason !== note) return `${reason} ${note}`;
  return reason || note || '';
}

interface LockedCellProps {
  text: string;
  note: string;
}

function LockedCell({ text, note }: LockedCellProps) {
  const tipId = useId();
  return (
    <>
      <span
        id={tipId}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          fontSize: '0.875rem',
          color: 'var(--mtrl-sys-color-on-surface-variant)',
        }}
      >
        <span>{text}</span>
        <Icon name="lockOutlined" size={14} />
      </span>
      <Tooltip for={tipId} text={`Locked: ${note}`} position="top" />
    </>
  );
}

interface RelayToneSelectProps {
  settings: GateSettings;
  setting: GateSettingRow;
  invalid?: string;
  label?: string;
  fullWidth?: boolean;
  disabled?: boolean;
}

/**
 * Dropdown selector for a relay tone-open digit (`—` for off/blank, or `1` through `9`).
 */
export function RelayToneSelect({
  settings,
  setting,
  invalid,
  label,
  fullWidth = false,
  disabled = false,
}: RelayToneSelectProps) {
  const isPhone = usePhone();
  const pageDisabled = usePageDisabled();
  const value = settings.current(setting).trim();
  const bg = invalid ? INVALID_BG : settingTone(settings, setting);
  const title = invalid
    ? `${invalid}\n${settingTitle(settings, setting)}`
    : settingTitle(settings, setting);
  const hasUnexpectedValue = value !== '' && !(TONE_DIGITS as readonly string[]).includes(value);
  const encodedValue = value === '' ? EMPTY_OPTION_VALUE : value;

  return (
    <div
      title={title}
      style={
        fullWidth ? { width: '100%', flexShrink: 0 } : { width: 78, minWidth: 78, flexShrink: 0 }
      }
    >
      <Select
        variant="filled"
        density={isPhone ? 'default' : 'compact'}
        label={label}
        value={encodedValue}
        error={Boolean(invalid)}
        supportingText={invalid}
        disabled={disabled || pageDisabled || !setting.editable}
        ariaLabel={setting.name}
        className={bg ? 'dk-input-tinted' : undefined}
        style={{
          ...(fullWidth ? { width: '100%' } : { width: 78, minWidth: 78 }),
          opacity: setting.editable ? undefined : 0.7,
          ...filledInputTintStyle(bg),
        }}
        onChange={(event) => {
          const next = event.detail.value ?? '';
          settings.edit(setting, next === EMPTY_OPTION_VALUE ? '' : next);
        }}
      >
        <SelectOption value={EMPTY_OPTION_VALUE} label="—" />
        {TONE_DIGITS.map((digit) => (
          <SelectOption key={digit} value={digit} label={digit} />
        ))}
        {hasUnexpectedValue && <SelectOption value={value} label={value} />}
      </Select>
    </div>
  );
}

/** Settings groups that have their own page (kept out of this editor). */
export const DEDICATED_GROUPS = new Set([
  'Holidays',
  'Facility Codes',
  'Hold Open',
  'Elevator',
  'Relay Elevator',
  'Security',
  'Anti-Pass Back',
]);

/**
 * Relays: one row per relay, one column per setting (strike time, the 4 open tones, entry code range, plus the
 * postal switch / rotary dial 9 checkboxes from RELAY_BITS).
 */
const RELAY_COLS: [string, string][] = [
  ['Time', 'Strike time (s)'],
  ['ToneMomentary', 'Momentary'],
  ['ToneHold', 'Hold'],
  ['ToneRelease', 'Release'],
  ['ToneHold1Hr', 'Hold 1 Hr'],
  ['EntryCodeRangeFrom', 'From'],
  ['EntryCodeRangeTo', 'To'],
];

interface FieldGridProps {
  settings: GateSettings;
  fields: GateSettingRow[];
  maxRelays: number;
}

function FieldGrid({ settings, fields, maxRelays }: FieldGridProps) {
  return (
    <SharedFieldGrid>
      {fields.map((setting) => (
        <Stack key={setting.key} gap={4}>
          <Typography
            variant="bodyMedium"
            as="div"
            style={{ display: 'flex', alignItems: 'center' }}
          >
            <span>{setting.name}</span>
            <HelpTip of={setting.key} />
          </Typography>
          <SchemaSettingField settings={settings} setting={setting} maxRelays={maxRelays} />
          {setting.note && (
            <Typography variant="labelMedium" tone="muted">
              {setting.note}
            </Typography>
          )}
        </Stack>
      ))}
    </SharedFieldGrid>
  );
}

interface FieldRowsProps {
  settings: GateSettings;
  fields: GateSettingRow[];
  boardInfo?: BoardInfo | null;
  maxRelays: number;
  clashKeys?: Set<string>;
}

// The setting name is a row header, so the value needs no repeated mobile label.
function FieldRows({ settings, fields, boardInfo, maxRelays, clashKeys }: FieldRowsProps) {
  return (
    <TableContainer style={TABLE_CONTAINER_STYLE}>
      <DataTable>
        <TableBody>
          {fields.map((setting) => {
            const clashInvalid = clashKeys?.has(setting.key) ? 'Duplicate digit' : undefined;
            return (
              <TableRow key={setting.key}>
                <TableCell header scope="row">
                  <Typography
                    variant="bodyMedium"
                    as="div"
                    style={{ display: 'flex', alignItems: 'center', fontWeight: 500 }}
                  >
                    <span>{setting.name}</span>
                    <HelpTip of={setting.key} />
                  </Typography>
                  {setting.note && (
                    <Typography
                      variant="labelMedium"
                      tone="muted"
                      style={{ display: 'block', fontWeight: 400 }}
                    >
                      {setting.note}
                    </Typography>
                  )}
                </TableCell>
                <TableCell>
                  <SchemaSettingField
                    settings={settings}
                    setting={setting}
                    boardInfo={boardInfo}
                    maxRelays={maxRelays}
                    fieldError={clashInvalid}
                  />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </DataTable>
    </TableContainer>
  );
}

interface RelayTableProps {
  settings: GateSettings;
  fields: GateSettingRow[];
  relayLabels: Record<string, string | undefined>;
  lockedRelays: Record<number, string>;
  relays: number[];
  nameCell?: (relay: number) => ReactNode;
  clash: { keys: Set<string>; lines: string[] };
  rangeErrors: Record<string, string>;
  maxRelays: number;
}

/**
 * Returns a plain-English note when the unselected LCD layout tab holds stored non-empty values
 * (evaluated against live draft values via `current(row)`), or `null` when empty.
 */
export function unselectedDisplayTabNote(
  fields: readonly GateSettingRow[],
  current: (row: GateSettingRow) => string,
  displayMode: 'single' | '8line',
): string | null {
  const hiddenGroup = displayMode === 'single' ? 'Display (8 line)' : 'Display (single line)';
  const nonEmpty = fields.filter(
    (row) => row.group === hiddenGroup && !row.secret && current(row).trim() !== '',
  );
  if (nonEmpty.length === 0) return null;
  const hiddenLabel = displayMode === 'single' ? '8-Line' : '2-Line';
  const noun = nonEmpty.length === 1 ? 'setting' : 'settings';
  const names = nonEmpty.map((row) => row.name).join(', ');
  return `${nonEmpty.length} stored ${hiddenLabel} display ${noun} (${names}) ${nonEmpty.length === 1 ? 'is' : 'are'} kept on the unselected layout tab.`;
}

/**
 * lockedRelays: relay -> note, for Tracker command relays. Their whole row is read-only: strike time is locked to
 * `'0'` while locked by Tracker (the actual stored value is preserved on the server), and the tones, entry code range,
 * postal switch and rotary dial 9 belong on relay 0 instead (DoorKing manual 3.1.3).
 * relays: the rows (0-2, plus the Tracker relays, which have only a name); nameCell: the name box of a relay.
 * clash: tone-open settings that share a digit (red).
 *
 * @param props - Component props.
 * @param props.settings - Settings map or configuration.
 * @param props.fields - Field names or field updates.
 * @param props.relayLabels - Relay labels.
 * @param props.lockedRelays - Relay -> note, for Tracker command relays.
 * @param props.relays - Relay numbers to show (0–2, plus enabled Tracker relays 3–18).
 * @param props.nameCell - The name box of a relay.
 * @param props.clash - Set of tone-open setting keys that share a duplicate digit.
 * @returns Rendered React element.
 */
function RelayTable({
  settings,
  fields,
  relayLabels,
  lockedRelays,
  relays,
  nameCell,
  clash,
  rangeErrors,
  maxRelays,
}: RelayTableProps) {
  const byKey = new Map(fields.map((setting) => [setting.key, setting]));
  const used = new Set<string>();
  const span = RELAY_COLS.length + RELAY_BITS.length;
  const rows = relays.map((relay) => {
    const customLabel =
      relayLabels[relay] && relayLabels[relay] !== `Relay ${relay}` ? relayLabels[relay] : '';
    if (relay > 2) {
      return (
        <TableRow key={relay}>
          <TableCell header scope="row">
            Relay {relay}
          </TableCell>
          <TableCell label="Name">{nameCell ? nameCell(relay) : customLabel}</TableCell>
          <TableCell colSpan={span}>
            <Typography variant="labelMedium" tone="muted">
              Tracker relay (
              {relay <= 10 ? 'Tracker 2, commanded by relay 2' : 'Tracker 1, commanded by relay 1'}
              ): times are set at the hardware
            </Typography>
          </TableCell>
        </TableRow>
      );
    }
    return (
      <TableRow key={relay}>
        <TableCell header scope="row">
          Relay {relay}
        </TableCell>
        <TableCell label="Name">
          {nameCell && !lockedRelays[relay] ? nameCell(relay) : customLabel}
        </TableCell>
        {RELAY_COLS.map(([suffix, heading]) => {
          const label = suffix.startsWith('Tone')
            ? `Tone to open · ${heading}`
            : suffix.startsWith('EntryCodeRange')
              ? `Entry code range · ${heading}`
              : heading;
          const setting = byKey.get(`relay${relay}${suffix}`);
          if (setting) used.add(setting.key);
          if (setting && lockedRelays[relay]) {
            const text = lockedSettingText(setting, settings.current(setting));
            const note = lockedRelayNote(
              byKey.get(`relay${relay}Time`)?.dormant?.reason,
              lockedRelays[relay],
            );
            return (
              <TableCell key={suffix} label={label}>
                <LockedCell text={text} note={note} />
              </TableCell>
            );
          }
          const fieldInvalid = setting
            ? (rangeErrors[setting.key] ??
              (clash.keys.has(setting.key) ? 'Duplicate digit' : undefined))
            : undefined;
          return (
            <TableCell key={suffix} label={label}>
              {setting ? (
                suffix.startsWith('Tone') ? (
                  <RelayToneSelect settings={settings} setting={setting} invalid={fieldInvalid} />
                ) : (
                  <SchemaSettingField
                    settings={settings}
                    setting={setting}
                    maxRelays={maxRelays}
                    fieldError={fieldInvalid}
                    compact
                    placeholder={suffix.startsWith('EntryCodeRange') ? '0000' : undefined}
                  />
                )
              ) : (
                <Typography variant="bodyMedium" tone="muted">
                  —
                </Typography>
              )}
            </TableCell>
          );
        })}
        {RELAY_BITS.map(([key, bitLabel]) => {
          const label = `Activated by · ${bitLabel}`;
          const setting = byKey.get(key);
          if (!setting)
            return (
              <TableCell key={key} label={label}>
                <Typography variant="bodyMedium" tone="muted">
                  —
                </Typography>
              </TableCell>
            );
          used.add(setting.key);
          const on = settings.current(setting)[relay] === '1';
          if (lockedRelays[relay]) {
            const note = lockedRelayNote(
              byKey.get(`relay${relay}Time`)?.dormant?.reason,
              lockedRelays[relay],
            );
            return (
              <TableCell key={key} label={label}>
                <LockedCell text={on ? 'On' : 'Off'} note={note} />
              </TableCell>
            );
          }
          const background =
            settings.current(setting)[relay] !== setting.value[relay]
              ? UNSAVED_BG
              : setting.value[relay] !== setting.gate[relay]
                ? PENDING_BG
                : undefined;
          return (
            <TableCell key={key} label={label} style={{ backgroundColor: background }}>
              <Box
                checked={on}
                ariaLabel={`${bitLabel} for Relay ${relay}`}
                onChange={(checked) =>
                  settings.edit(setting, setBit(settings.current(setting), relay, checked))
                }
              />
            </TableCell>
          );
        })}
      </TableRow>
    );
  });
  const rest = fields.filter((setting) => !used.has(setting.key));
  return (
    <Stack gap={16}>
      <TableContainer>
        <DataTable>
          <TableHead>
            <TableRow>
              <TableCell header rowSpan={2}>
                Relay
              </TableCell>
              <TableCell header rowSpan={2}>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                  <span>Name</span>
                  <HelpTip of="relayName" />
                </span>
              </TableCell>
              <TableCell header rowSpan={2}>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                  <span>Strike time (s)</span>
                  <HelpTip of="strikeTime" />
                </span>
              </TableCell>
              <TableCell header colSpan={4} align="center">
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                  <span>Tone to open</span>
                  <HelpTip of="toneToOpen" />
                </span>
              </TableCell>
              <TableCell header colSpan={2} align="center">
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                  <span>Entry code range</span>
                  <HelpTip of="entryCodeRange" />
                </span>
              </TableCell>
              <TableCell header colSpan={2} align="center">
                Activated by
              </TableCell>
            </TableRow>
            <TableRow>
              {RELAY_COLS.slice(1).map(([k, colLabel]) => (
                <TableCell header key={k}>
                  {colLabel}
                </TableCell>
              ))}
              {RELAY_BITS.map(([k, colLabel]) => (
                <TableCell header key={k}>
                  <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                    <span>{colLabel}</span>
                    <HelpTip of={k === 'relayPostalSwitch' ? 'postalSwitch' : 'rotaryDial9'} />
                  </span>
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>{rows}</TableBody>
        </DataTable>
      </TableContainer>
      {Object.keys(lockedRelays).length > 0 && (
        <DormantValuesNote
          notes={Object.entries(lockedRelays).map(([relay, note]) => ({
            scope: 'setting',
            code: 'TRACKER_LOCKED',
            key: `relay${relay}Time`,
            label: `Relay ${relay}`,
            message: lockedRelayNote(byKey.get(`relay${relay}Time`)?.dormant?.reason, note),
          }))}
        />
      )}
      {rest.length > 0 && <FieldGrid settings={settings} fields={rest} maxRelays={maxRelays} />}
    </Stack>
  );
}

/**
 * Mobile tonal card list for relay settings (Relays 0–2 plus enabled Tracker relays), matching Android's
 * BoardSettingsScreen → Relays layout with 1–9 tone dropdowns, inline renaming, strike time, entry code range,
 * postal switch and rotary dial 9 chips.
 */
function RelayCards({
  settings,
  fields,
  relayLabels,
  lockedRelays,
  relays,
  nameCell,
  clash,
  rangeErrors,
  maxRelays,
}: RelayTableProps) {
  const byKey = new Map(fields.map((setting) => [setting.key, setting]));
  const used = new Set<string>();
  for (const relay of relays) {
    if (relay > 2) continue;
    for (const [suffix] of RELAY_COLS) {
      const s = byKey.get(`relay${relay}${suffix}`);
      if (s) used.add(s.key);
    }
  }
  const postalField = byKey.get('relayPostalSwitch');
  const rotaryField = byKey.get('relayRotaryDial9');
  if (postalField) used.add(postalField.key);
  if (rotaryField) used.add(rotaryField.key);
  const rest = fields.filter((setting) => !used.has(setting.key));

  return (
    <Stack gap={12}>
      {relays.map((relay) => {
        const customLabel =
          relayLabels[relay] && relayLabels[relay] !== `Relay ${relay}` ? relayLabels[relay] : '';
        const lockedNote = lockedRelays[relay];
        const isLocked = Boolean(lockedNote);
        const timeField = relay <= 2 ? byKey.get(`relay${relay}Time`) : undefined;
        const rangeFromField =
          relay <= 2 ? byKey.get(`relay${relay}EntryCodeRangeFrom`) : undefined;
        const rangeToField = relay <= 2 ? byKey.get(`relay${relay}EntryCodeRangeTo`) : undefined;
        const toneFields =
          relay <= 2
            ? RELAY_TONE_COLS.map(([suffix, label]) => ({
                suffix,
                label,
                setting: byKey.get(`relay${relay}${suffix}`),
              }))
            : [];

        const relayFields = [
          timeField,
          rangeFromField,
          rangeToField,
          ...toneFields.map((t) => t.setting),
        ].filter((f): f is GateSettingRow => Boolean(f));

        const bitEdited =
          relay <= 2 &&
          [postalField, rotaryField].some(
            (f) => f && settings.current(f)[relay] !== f.value[relay],
          );
        const bitPending =
          relay <= 2 &&
          [postalField, rotaryField].some((f) => f && f.value[relay] !== f.gate[relay]);
        const dirty = relayFields.some((f) => f.key in settings.edits) || bitEdited;
        const pending = !dirty && (relayFields.some((f) => f.value !== f.gate) || bitPending);
        const timeError = timeField
          ? validateSettingValue1812(timeField, settings.current(timeField))
          : undefined;
        const fromError = rangeFromField ? rangeErrors[rangeFromField.key] : undefined;
        const toError = rangeToField ? rangeErrors[rangeToField.key] : undefined;

        return (
          <Surface key={relay} level={1} pad={16} radius="card">
            <Stack gap={12}>
              <Inline gap={8} align="center" justify="space-between">
                <Stack gap={2} style={{ minWidth: 0 }}>
                  <Typography variant="titleMedium" noWrap style={{ fontWeight: 600 }}>
                    {customLabel || `Relay ${relay}`}
                  </Typography>
                  {customLabel && (
                    <Typography variant="labelMedium" tone="muted">
                      Relay {relay}
                    </Typography>
                  )}
                </Stack>
                {isLocked ? (
                  <StatusChip
                    size="sm"
                    tone="neutral"
                    icon="lockOutlined"
                    label="Tracker command"
                  />
                ) : dirty ? (
                  <StatusChip size="sm" tone="primary" label="Unsaved" />
                ) : pending ? (
                  <StatusChip size="sm" tone="success" label="Not sent" />
                ) : null}
              </Inline>

              {nameCell && !isLocked ? nameCell(relay) : null}

              {relay > 2 ? (
                <Typography variant="bodyMedium" tone="muted">
                  {relay <= 10
                    ? 'Tracker 2 relay (commanded by Relay 2): times are set at the Tracker hardware.'
                    : 'Tracker 1 relay (commanded by Relay 1): times are set at the Tracker hardware.'}
                </Typography>
              ) : isLocked ? (
                <Stack gap={10}>
                  <DormantValuesNote
                    message={lockedRelayNote(timeField?.dormant?.reason, lockedNote)}
                  />
                  {timeField && (
                    <Inline gap={8} align="center" justify="space-between">
                      <Typography variant="labelMedium" tone="muted" style={{ fontWeight: 600 }}>
                        Strike time (seconds)
                      </Typography>
                      <Typography variant="bodyMedium" tone="muted">
                        {lockedSettingText(timeField, settings.current(timeField))}
                      </Typography>
                    </Inline>
                  )}
                  {toneFields.some((t) => t.setting) && (
                    <Stack gap={4}>
                      <Typography variant="labelMedium" tone="muted" style={{ fontWeight: 600 }}>
                        Tone to open
                      </Typography>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                          gap: 6,
                        }}
                      >
                        {toneFields.map(({ suffix, label, setting }) =>
                          setting ? (
                            <Inline key={suffix} gap={6} align="center" justify="space-between">
                              <Typography variant="labelMedium" tone="muted">
                                {label}
                              </Typography>
                              <Typography variant="bodyMedium" tone="muted">
                                {lockedSettingText(setting, settings.current(setting))}
                              </Typography>
                            </Inline>
                          ) : null,
                        )}
                      </div>
                    </Stack>
                  )}
                  {(rangeFromField || rangeToField) && (
                    <Stack gap={4}>
                      <Typography variant="labelMedium" tone="muted" style={{ fontWeight: 600 }}>
                        Entry code range
                      </Typography>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                          gap: 6,
                        }}
                      >
                        {rangeFromField && (
                          <Inline gap={6} align="center" justify="space-between">
                            <Typography variant="labelMedium" tone="muted">
                              From
                            </Typography>
                            <Typography variant="bodyMedium" tone="muted">
                              {lockedSettingText(rangeFromField, settings.current(rangeFromField))}
                            </Typography>
                          </Inline>
                        )}
                        {rangeToField && (
                          <Inline gap={6} align="center" justify="space-between">
                            <Typography variant="labelMedium" tone="muted">
                              To
                            </Typography>
                            <Typography variant="bodyMedium" tone="muted">
                              {lockedSettingText(rangeToField, settings.current(rangeToField))}
                            </Typography>
                          </Inline>
                        )}
                      </div>
                    </Stack>
                  )}
                  {(postalField || rotaryField) && (
                    <Stack gap={4}>
                      <Typography variant="labelMedium" tone="muted" style={{ fontWeight: 600 }}>
                        Activated by
                      </Typography>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                          gap: 6,
                        }}
                      >
                        {RELAY_BITS.map(([key, bitLabel]) => {
                          const setting = byKey.get(key);
                          if (!setting) return null;
                          const on = settings.current(setting)[relay] === '1';
                          return (
                            <Inline key={key} gap={6} align="center" justify="space-between">
                              <Typography variant="labelMedium" tone="muted">
                                {bitLabel}
                              </Typography>
                              <Typography variant="bodyMedium" tone="muted">
                                {on ? 'On' : 'Off'}
                              </Typography>
                            </Inline>
                          );
                        })}
                      </div>
                    </Stack>
                  )}
                </Stack>
              ) : (
                <>
                  {timeField && (
                    <Stack gap={4}>
                      <Typography variant="labelMedium" tone="muted" style={{ fontWeight: 600 }}>
                        Strike time (seconds)
                      </Typography>
                      <SchemaSettingField
                        settings={settings}
                        setting={timeField}
                        maxRelays={maxRelays}
                        fieldError={timeError}
                      />
                    </Stack>
                  )}

                  {toneFields.some((t) => t.setting) && (
                    <Stack gap={8}>
                      <Typography
                        variant="labelMedium"
                        tone="muted"
                        as="div"
                        style={{ fontWeight: 600, display: 'flex', alignItems: 'center' }}
                      >
                        <span>Tone to open</span>
                        <HelpTip of="toneToOpen" />
                      </Typography>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                          gap: 10,
                        }}
                      >
                        {toneFields.map(({ suffix, label, setting }) =>
                          setting ? (
                            <RelayToneSelect
                              key={suffix}
                              settings={settings}
                              setting={setting}
                              label={label}
                              fullWidth
                              invalid={clash.keys.has(setting.key) ? 'Duplicate digit' : undefined}
                            />
                          ) : null,
                        )}
                      </div>
                    </Stack>
                  )}

                  {(rangeFromField || rangeToField) && (
                    <Stack gap={8}>
                      <Typography
                        variant="labelMedium"
                        tone="muted"
                        as="div"
                        style={{ fontWeight: 600, display: 'flex', alignItems: 'center' }}
                      >
                        <span>Entry code range</span>
                        <HelpTip of="entryCodeRange" />
                      </Typography>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                          gap: 10,
                        }}
                      >
                        {rangeFromField && (
                          <Stack gap={4}>
                            <Typography variant="labelMedium" tone="muted">
                              From
                            </Typography>
                            <SchemaSettingField
                              settings={settings}
                              setting={rangeFromField}
                              maxRelays={maxRelays}
                              fieldError={fromError}
                              placeholder="0000"
                            />
                          </Stack>
                        )}
                        {rangeToField && (
                          <Stack gap={4}>
                            <Typography variant="labelMedium" tone="muted">
                              To
                            </Typography>
                            <SchemaSettingField
                              settings={settings}
                              setting={rangeToField}
                              maxRelays={maxRelays}
                              fieldError={toError}
                              placeholder="0000"
                            />
                          </Stack>
                        )}
                      </div>
                    </Stack>
                  )}

                  {(postalField || rotaryField) && (
                    <Stack gap={6}>
                      <Typography variant="labelMedium" tone="muted" style={{ fontWeight: 600 }}>
                        Activated by
                      </Typography>
                      <div className="dk-chip-row">
                        {RELAY_BITS.map(([key, bitLabel]) => {
                          const setting = byKey.get(key);
                          if (!setting) return null;
                          const on = settings.current(setting)[relay] === '1';
                          return (
                            <TogglePill
                              key={key}
                              label={bitLabel}
                              active={on}
                              ariaLabel={`${bitLabel} for Relay ${relay}`}
                              onToggle={(checked) =>
                                settings.edit(
                                  setting,
                                  setBit(settings.current(setting), relay, checked),
                                )
                              }
                            />
                          );
                        })}
                      </div>
                    </Stack>
                  )}
                </>
              )}
            </Stack>
          </Surface>
        );
      })}
      {rest.length > 0 && <FieldGrid settings={settings} fields={rest} maxRelays={maxRelays} />}
    </Stack>
  );
}

interface GateSettingsEditorProps {
  settings: GateSettings;
  view: 'prefs' | 'relays' | 'display';
  displayMode?: 'single' | '8line';
  relayLabels?: Record<string, string | undefined>;
  lockedRelays?: Record<number, string>;
  relays?: number[];
  nameCell?: (relay: number) => ReactNode;
  gapi: GateApi;
  onReload: () => Promise<void> | void;
  capabilities: GateCapabilities;
}

/**
 * The gate settings editor. prefs (System Settings): every group except Relays and Display; relays: the Relays
 * group; display: the Display group of the LCD layout chosen (single line or 8 line).
 * relays / nameCell: the Relays view's rows and name boxes (see RelayTable).
 *
 * @param props - Component props.
 * @param props.settings - Settings map or configuration.
 * @param props.view - View.
 * @param [props.displayMode] - Display mode.
 * @param [props.relayLabels] - Relay labels.
 * @param [props.lockedRelays] - Locked relays.
 * @param [props.relays] - The Relays group.
 * @param props.nameCell - Name cell.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.onReload - Callback to reload the gate data.
 * @returns Rendered React element.
 */
export function GateSettingsEditor({
  settings,
  view,
  displayMode = 'single',
  relayLabels = {},
  lockedRelays = {},
  relays = [0, 1, 2],
  nameCell,
  gapi,
  onReload,
  capabilities,
}: GateSettingsEditorProps) {
  const isPhone = usePhone();
  const is1812 = capabilities.systemFamily === 'series1812';
  const boardInfo = settings.reply?.boardInfo ?? null;
  const { maxRelays } = capabilities;
  const shown = is1812
    ? settings.fields
    : settings.fields.filter((setting) => !DEDICATED_GROUPS.has(setting.group));
  const presentGroups = [...new Set(shown.map((setting) => setting.group))];
  const orderedGroups = is1812
    ? [
        ...SERIES1812_SETTING_GROUPS.filter((group) => presentGroups.includes(group)),
        ...presentGroups.filter(
          (group) => !(SERIES1812_SETTING_GROUPS as readonly string[]).includes(group),
        ),
      ]
    : presentGroups;
  const hiddenDisplay = displayMode === 'single' ? 'Display (8 line)' : 'Display (single line)';
  const hiddenDisplayNote =
    view === 'display' ? unselectedDisplayTabNote(shown, settings.current, displayMode) : null;
  const wanted =
    is1812 && view === 'prefs'
      ? orderedGroups
      : orderedGroups.filter((group) =>
          view === 'display'
            ? group.startsWith('Display') && group !== hiddenDisplay
            : view === 'relays'
              ? group === 'Relays'
              : !group.startsWith('Display') && group !== 'Relays',
        );
  const clash = wanted.includes('Relays')
    ? toneClashes(settings, lockedRelays, is1812)
    : { keys: new Set<string>(), lines: [] };
  const rangeErrors = !is1812 && wanted.includes('Relays') ? relayRangeErrorsFor(settings) : {};
  const rangeErrorLines = [...new Set(Object.values(rangeErrors))];
  const schemaErrors = Object.keys(settings.edits)
    .map((key) => {
      const setting = settings.field(key);
      if (!setting) return undefined;
      const error = validateSettingValue1812(setting, settings.edits[key] ?? '', maxRelays);
      return error ? `${setting.name}: ${error}` : undefined;
    })
    .filter((msg): msg is string => Boolean(msg));
  const blocked = clash.lines.length
    ? 'Two or more tones use the same digit; change the red boxes first'
    : rangeErrorLines.length
      ? rangeErrorLines[0]
      : schemaErrors.length
        ? schemaErrors[0]
        : undefined;
  const fwBanners = is1812 ? firmwareBanners1812(boardInfo) : [];
  const notes1812 =
    is1812 && view === 'prefs' ? collectPageDormancyNotes(settings, capabilities) : [];

  return (
    <Stack gap={isPhone ? 12 : 24}>
      {is1812 && !capabilities.writesEnabled && (
        <Alert severity="info">
          Sending changes to this 1812 board is currently disabled on the server. You can still edit
          and save the working copy.
        </Alert>
      )}
      {fwBanners.map((banner) => (
        <Alert key={banner.message} severity={banner.severity}>
          {banner.message}
        </Alert>
      ))}
      <SettingsBar settings={settings} gapi={gapi} onReload={onReload} blocked={blocked} />
      <DormantValuesNote notes={notes1812} />
      {view === 'display' && (
        <DormantValuesNote title="Unselected LCD layout" message={hiddenDisplayNote} />
      )}
      {view === 'display'
        ? wanted.map((group) => (
            <Stack key={group} gap={12}>
              <Typography variant="titleLarge" as="h3" style={{ fontWeight: 600, margin: 0 }}>
                {group}
              </Typography>
              {isPhone ? (
                <Stack gap={10}>
                  {shown
                    .filter((setting) => setting.group === group)
                    .map((setting) => (
                      <Surface key={setting.key} level={1} radius="lg" pad={14}>
                        <Stack gap={6} style={{ minWidth: 0 }}>
                          <Typography
                            variant="labelMedium"
                            tone="muted"
                            style={{ fontWeight: 600 }}
                          >
                            {setting.name}
                          </Typography>
                          <SchemaSettingField
                            settings={settings}
                            setting={setting}
                            boardInfo={boardInfo}
                            maxRelays={maxRelays}
                          />
                        </Stack>
                      </Surface>
                    ))}
                </Stack>
              ) : (
                <TableContainer style={{ maxWidth: '100%' }}>
                  <DataTable>
                    <TableHead>
                      <TableRow>
                        <TableCell header>Setting</TableCell>
                        <TableCell header>Value</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {shown
                        .filter((setting) => setting.group === group)
                        .map((setting) => (
                          <TableRow key={setting.key}>
                            <TableCell label="Setting">{setting.name}</TableCell>
                            <TableCell label="Value">
                              <SchemaSettingField
                                settings={settings}
                                setting={setting}
                                boardInfo={boardInfo}
                                maxRelays={maxRelays}
                              />
                            </TableCell>
                          </TableRow>
                        ))}
                    </TableBody>
                  </DataTable>
                </TableContainer>
              )}
            </Stack>
          ))
        : wanted.map((group) => (
            <Stack key={group} gap={12}>
              {view === 'prefs' && (
                <Typography variant="titleLarge" as="h3" style={{ fontWeight: 600, margin: 0 }}>
                  {group}
                </Typography>
              )}
              {group === 'Relays' && clash.lines.length > 0 && (
                <Alert severity="error" role="alert">
                  <strong>Each tone-open digit can be used only once.</strong> Change the red boxes
                  before saving:
                  <ul style={{ margin: 0, paddingLeft: 20 }}>
                    {clash.lines.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </Alert>
              )}
              {group === 'Relays' && !is1812 && rangeErrorLines.length > 0 && (
                <Alert severity="error" role="alert">
                  <strong>Invalid entry code range.</strong> Change the red boxes before saving:
                  <ul style={{ margin: 0, paddingLeft: 20 }}>
                    {rangeErrorLines.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </Alert>
              )}
              {group === 'Relays' && !is1812 ? (
                isPhone ? (
                  <RelayCards
                    settings={settings}
                    fields={shown.filter((setting) => setting.group === group)}
                    relayLabels={relayLabels}
                    lockedRelays={lockedRelays}
                    relays={relays}
                    nameCell={nameCell}
                    clash={clash}
                    rangeErrors={rangeErrors}
                    maxRelays={maxRelays}
                  />
                ) : (
                  <RelayTable
                    settings={settings}
                    fields={shown.filter((setting) => setting.group === group)}
                    relayLabels={relayLabels}
                    lockedRelays={lockedRelays}
                    relays={relays}
                    nameCell={nameCell}
                    clash={clash}
                    rangeErrors={rangeErrors}
                    maxRelays={maxRelays}
                  />
                )
              ) : (
                <FieldRows
                  settings={settings}
                  fields={shown.filter((setting) => setting.group === group)}
                  boardInfo={boardInfo}
                  maxRelays={maxRelays}
                  clashKeys={group === 'Relays' ? clash.keys : undefined}
                />
              )}
            </Stack>
          ))}
    </Stack>
  );
}

interface GateSettingsPageProps {
  gapi: GateApi;
  onReload: () => Promise<void>;
  capabilities: GateCapabilities;
}

// Gate Settings: board-level settings from the working copy (Series-30 names.bin or 1812 data1812.bin).
export function GateSettingsPage({ gapi, onReload, capabilities }: GateSettingsPageProps) {
  const isPhone = usePhone();
  const settings = useGateSettings(gapi);
  return (
    <Stack gap={isPhone ? 10 : 24}>
      <Typography
        as="h1"
        variant={isPhone ? 'titleLarge' : 'headlineSmall'}
        style={{
          display: 'flex',
          alignItems: 'center',
          fontWeight: isPhone ? 500 : 700,
          margin: 0,
        }}
      >
        Gate Settings
      </Typography>
      <GateSettingsEditor
        settings={settings}
        view="prefs"
        gapi={gapi}
        onReload={onReload}
        capabilities={capabilities}
      />
    </Stack>
  );
}
