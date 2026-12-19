import type { ReactNode } from 'react';
import {
  Alert,
  Box as MuiBox,
  Chip,
  FormControl,
  FormHelperText,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import type { BoardInfo, GateCapabilities, GateSettingRow, SystemFamily } from '../types.ts';
import type { GateApi } from '../api.ts';
import { HelpTip } from '../HelpTip.tsx';
import { isSeries1812 } from '../lib/shared.ts';
import { usePhone } from '../phone.ts';
import { Box, INVALID_BG, PENDING_BG, setBit, TogglePill, UNSAVED_BG } from './GroupPage.tsx';
import { SchemaSettingField } from './SchemaSettingField.tsx';
import { SettingInput, SettingsBar, settingTitle, settingTone } from './SettingsBar.tsx';
import { firmwareBanners1812, SERIES1812_SETTING_GROUPS, validateSettingValue1812 } from './settingValue1812.ts';
import { useGateSettings, type GateSettings } from './useGateSettings.ts';

/** Relay bitmask settings shown as a checkbox per relay (bit r = relay r). */
const RELAY_BITS: [string, string][] = [['relayPostalSwitch', 'Postal switch'], ['relayRotaryDial9', 'Rotary dial 9']];

/** Valid tone-open digits (1–9); empty string means off/blank. */
const TONE_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

const RELAY_TONE_COLS: [string, string][] = [
  ['ToneMomentary', 'Momentary'],
  ['ToneHold', 'Hold'],
  ['ToneRelease', 'Release'],
  ['ToneHold1Hr', 'Hold 1 Hr'],
];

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
  const value = settings.current(setting).trim();
  const bg = invalid ? INVALID_BG : settingTone(settings, setting);
  const title = invalid ? `${invalid}\n${settingTitle(settings, setting)}` : settingTitle(settings, setting);
  const hasUnexpectedValue = value !== '' && !(TONE_DIGITS as readonly string[]).includes(value);
  const labelId = label ? `${setting.key}-label` : undefined;

  return (
    <FormControl
      size="small"
      error={Boolean(invalid)}
      fullWidth={fullWidth}
      disabled={disabled || !setting.editable}
      title={title}
      sx={fullWidth ? undefined : { minWidth: 72, flexShrink: 0 }}
    >
      {label && (
        <InputLabel id={labelId} shrink>
          {label}
        </InputLabel>
      )}
      <Select
        labelId={labelId}
        label={label}
        displayEmpty
        value={value}
        inputProps={{
          'aria-label': setting.name,
          'aria-invalid': Boolean(invalid) || undefined,
        }}
        renderValue={(selected) => (selected ? String(selected) : '—')}
        sx={{
          backgroundColor: bg,
          opacity: setting.editable ? undefined : 0.7,
          ...(!fullWidth ? { '& .MuiSelect-select': { py: 0.5, fontSize: '0.85rem' } } : {}),
        }}
        onChange={(event) => settings.edit(setting, String(event.target.value))}
      >
        <MenuItem value="">—</MenuItem>
        {TONE_DIGITS.map((digit) => (
          <MenuItem key={digit} value={digit}>{digit}</MenuItem>
        ))}
        {hasUnexpectedValue && <MenuItem value={value}>{value}</MenuItem>}
      </Select>
      {invalid && <FormHelperText sx={{ mx: 0 }}>{invalid}</FormHelperText>}
    </FormControl>
  );
}

/** Settings groups that have their own page (kept out of this editor). */
export const DEDICATED_GROUPS = new Set(['Holidays', 'Facility Codes', 'Hold Open', 'Elevator', 'Relay Elevator', 'Security', 'Anti-Pass Back']);

/**
 * Relays: one row per relay, one column per setting (strike time, the 4 open tones, entry code range, plus the
 * postal switch / rotary dial 9 checkboxes from RELAY_BITS).
 */
const RELAY_COLS: [string, string][] = [
  ['Time', 'Strike time (s)'], ['ToneMomentary', 'Momentary'], ['ToneHold', 'Hold'], ['ToneRelease', 'Release'],
  ['ToneHold1Hr', 'Hold 1 Hr'], ['EntryCodeRangeFrom', 'From'], ['EntryCodeRangeTo', 'To'],
];

interface FieldGridProps {
  settings: GateSettings;
  fields: GateSettingRow[];
}

function FieldGrid({ settings, fields }: FieldGridProps) {
  return (
    <MuiBox sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(3, 1fr)' }, gap: 2 }}>
      {fields.map((setting) => (
        <Stack key={setting.key} spacing={0.5} component="label">
          <Typography variant="body2" sx={{ display: 'flex', alignItems: 'center' }}>
            {setting.name}<HelpTip of={setting.key} />
          </Typography>
          <SettingInput settings={settings} setting={setting} />
          {setting.note && <Typography variant="caption" color="text.secondary">{setting.note}</Typography>}
        </Stack>
      ))}
    </MuiBox>
  );
}

interface FieldRowsProps {
  settings: GateSettings;
  fields: GateSettingRow[];
  boardInfo?: BoardInfo | null;
  maxRelays?: number;
  clashKeys?: Set<string>;
}

// One row per setting: label and note on the left, schema-driven or legacy input on the right.
function FieldRows({ settings, fields, boardInfo, maxRelays, clashKeys }: FieldRowsProps) {
  return (
    <TableContainer component={Paper} variant="outlined" sx={{ width: 'fit-content', maxWidth: '100%' }}>
      <Table size="small">
        <TableBody>
          {fields.map((setting) => {
            const clashInvalid = clashKeys?.has(setting.key) ? 'Duplicate digit' : undefined;
            return (
              <TableRow key={setting.key}>
                <TableCell component="th" scope="row">
                  <Typography variant="body2" sx={{ display: 'flex', alignItems: 'center' }}>
                    {setting.name}<HelpTip of={setting.key} />
                  </Typography>
                  {setting.note && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{setting.note}</Typography>}
                </TableCell>
                <TableCell>
                  {setting.kind
                    ? (
                      <SchemaSettingField
                        settings={settings}
                        setting={setting}
                        boardInfo={boardInfo}
                        maxRelays={maxRelays}
                        clashInvalid={clashInvalid}
                      />
                    ) : <SettingInput settings={settings} setting={setting} invalid={clashInvalid} />}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

/**
 * Tone-open settings whose digit another tone also uses, and one line per clashing digit. Tracker command relays are
 * left out (their row is locked); the server refuses the same clashes.
 *
 * @param settings - Settings map or configuration.
 * @param locked - `Record<number, string>` value.
 * @returns `{ keys: Set<string>; lines: string[] }` result.
 */
function toneClashes(settings: GateSettings, locked: Record<number, string>): { keys: Set<string>; lines: string[] } {
  const uses = new Map<string, GateSettingRow[]>();
  for (const setting of settings.fields) {
    const match = /^relay(\d)Tone/.exec(setting.key);
    const v = settings.current(setting).trim();
    if (!match || !v || locked[Number(match[1])]) continue;
    uses.set(v, [...(uses.get(v) || []), setting]);
  }
  const clashes = [...uses].filter(([, list]) => list.length > 1);
  return {
    keys: new Set(clashes.flatMap(([, list]) => list.map((setting) => setting.key))),
    lines: clashes.map(([digit, list]) => `Digit ${digit}: ${list.map((setting) => setting.name.replace(' tone open: ', ' ')).join(', ')}`),
  };
}

interface RelayTableProps {
  settings: GateSettings;
  fields: GateSettingRow[];
  relayLabels: Record<string, string | undefined>;
  lockedRelays: Record<number, string>;
  relays: number[];
  nameCell?: (relay: number) => ReactNode;
  clash: { keys: Set<string>; lines: string[] };
}

/**
 * lockedRelays: relay -> note, for Tracker command relays. Their whole row is read-only: strike time fixed at 00, and
 * the tones, entry code range, postal switch and rotary dial 9 belong on relay 0 instead (DoorKing manual 3.1.3).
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
function RelayTable({ settings, fields, relayLabels, lockedRelays, relays, nameCell, clash }: RelayTableProps) {
  const byKey = new Map(fields.map((setting) => [setting.key, setting]));
  const used = new Set<string>();
  const label = (relay: number) => (relayLabels[relay] && relayLabels[relay] !== `Relay ${relay}` ? relayLabels[relay] : '');
  const span = RELAY_COLS.length + RELAY_BITS.length;
  const rows = relays.map((relay) => (relay > 2 ? (
    <TableRow key={relay}>
      <TableCell component="th" scope="row">Relay {relay}</TableCell>
      <TableCell>{nameCell ? nameCell(relay) : label(relay)}</TableCell>
      <TableCell colSpan={span}>
        <Typography variant="caption" color="text.secondary">
          Tracker relay ({relay <= 10 ? 'Tracker 2, commanded by relay 2' : 'Tracker 1, commanded by relay 1'}): times are set at the hardware
        </Typography>
      </TableCell>
    </TableRow>
  ) : (
    <TableRow key={relay}>
      <TableCell component="th" scope="row">Relay {relay}</TableCell>
      <TableCell>{nameCell ? nameCell(relay) : label(relay)}</TableCell>
      {RELAY_COLS.map(([suffix]) => {
        const setting = byKey.get(`relay${relay}${suffix}`);
        if (setting) used.add(setting.key);
        if (setting && lockedRelays[relay]) {
          const text = suffix === 'Time' ? '00' : settings.current(setting) || '—';
          return (
            <TableCell key={suffix}>
              <Tooltip title={`Locked: ${lockedRelays[relay]}`}>
                <Typography variant="body2" color="text.secondary" component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                  {text}<LockOutlinedIcon sx={{ fontSize: 14 }} />
                </Typography>
              </Tooltip>
            </TableCell>
          );
        }
        return (
          <TableCell key={suffix}>
            {setting
              ? (suffix.startsWith('Tone')
                ? <RelayToneSelect settings={settings} setting={setting} invalid={clash.keys.has(setting.key) ? 'Duplicate digit' : undefined} />
                : <SettingInput settings={settings} setting={setting} invalid={clash.keys.has(setting.key) ? 'Duplicate digit' : undefined} />)
              : <Typography variant="body2" color="text.secondary">—</Typography>}
          </TableCell>
        );
      })}
      {RELAY_BITS.map(([key, bitLabel]) => {
        const setting = byKey.get(key);
        if (!setting) return <TableCell key={key}><Typography variant="body2" color="text.secondary">—</Typography></TableCell>;
        used.add(setting.key);
        const on = settings.current(setting)[relay] === '1';
        if (lockedRelays[relay]) {
          return (
            <TableCell key={key}>
              <Tooltip title={`Locked: ${lockedRelays[relay]}`}>
                <Typography variant="body2" color="text.secondary" component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                  {on ? 'On' : 'Off'}<LockOutlinedIcon sx={{ fontSize: 14 }} />
                </Typography>
              </Tooltip>
            </TableCell>
          );
        }
        const background = settings.current(setting)[relay] !== setting.value[relay] ? UNSAVED_BG
          : setting.value[relay] !== setting.gate[relay] ? PENDING_BG : undefined;
        return (
          <TableCell key={key} sx={{ backgroundColor: background }}>
            <Box
              checked={on}
              ariaLabel={`${bitLabel} for Relay ${relay}`}
              onChange={(checked) => settings.edit(setting, setBit(settings.current(setting), relay, checked))}
            />
          </TableCell>
        );
      })}
    </TableRow>
  )));
  const rest = fields.filter((setting) => !used.has(setting.key));
  return (
    <Stack spacing={2}>
      <TableContainer component={Paper} variant="outlined" sx={{ maxWidth: '100%' }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell rowSpan={2}>Relay</TableCell>
              <TableCell rowSpan={2}>Name<HelpTip of="relayName" /></TableCell>
              <TableCell rowSpan={2}>Strike time (s)<HelpTip of="strikeTime" /></TableCell>
              <TableCell colSpan={4}>Tone to open<HelpTip of="toneToOpen" /></TableCell>
              <TableCell colSpan={2}>Entry code range<HelpTip of="entryCodeRange" /></TableCell>
              <TableCell colSpan={2}>Activated by</TableCell>
            </TableRow>
            <TableRow>
              {RELAY_COLS.slice(1).map(([k, colLabel]) => <TableCell key={k}>{colLabel}</TableCell>)}
              {RELAY_BITS.map(([k, colLabel]) => (
                <TableCell key={k}>{colLabel}<HelpTip of={k === 'relayPostalSwitch' ? 'postalSwitch' : 'rotaryDial9'} /></TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>{rows}</TableBody>
        </Table>
      </TableContainer>
      {Object.entries(lockedRelays).map(([relay, note]) => (
        <Typography key={relay} variant="caption" color="text.secondary">Relay {relay}: {note}</Typography>
      ))}
      {rest.length > 0 && <FieldGrid settings={settings} fields={rest} />}
    </Stack>
  );
}

/**
 * Mobile tonal card list for relay settings (Relays 0–2 plus enabled Tracker relays), matching Android's
 * BoardSettingsScreen → Relays layout with 1–9 tone dropdowns, inline renaming, strike time, entry code range,
 * postal switch and rotary dial 9 chips.
 */
function RelayCards({ settings, fields, relayLabels, lockedRelays, relays, nameCell, clash }: RelayTableProps) {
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
    <Stack spacing={1.5}>
      {relays.map((relay) => {
        const customLabel = relayLabels[relay] && relayLabels[relay] !== `Relay ${relay}` ? relayLabels[relay] : '';
        const lockedNote = lockedRelays[relay];
        const isLocked = Boolean(lockedNote);
        const timeField = relay <= 2 ? byKey.get(`relay${relay}Time`) : undefined;
        const rangeFromField = relay <= 2 ? byKey.get(`relay${relay}EntryCodeRangeFrom`) : undefined;
        const rangeToField = relay <= 2 ? byKey.get(`relay${relay}EntryCodeRangeTo`) : undefined;
        const toneFields = relay <= 2
          ? RELAY_TONE_COLS.map(([suffix, label]) => ({ suffix, label, setting: byKey.get(`relay${relay}${suffix}`) }))
          : [];

        const relayFields = [
          timeField,
          rangeFromField,
          rangeToField,
          ...toneFields.map((t) => t.setting),
        ].filter((f): f is GateSettingRow => Boolean(f));

        const bitEdited = relay <= 2 && [postalField, rotaryField].some(
          (f) => f && settings.current(f)[relay] !== f.value[relay],
        );
        const bitPending = relay <= 2 && [postalField, rotaryField].some(
          (f) => f && f.value[relay] !== f.gate[relay],
        );
        const dirty = relayFields.some((f) => f.key in settings.edits) || bitEdited;
        const pending = !dirty && (relayFields.some((f) => f.value !== f.gate) || bitPending);

        return (
          <Paper
            key={relay}
            elevation={0}
            sx={{
              p: 2,
              borderRadius: '12px',
              bgcolor: 'var(--md-surface-low)',
            }}
          >
            <Stack spacing={1.5}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                <Stack sx={{ minWidth: 0 }}>
                  <Typography variant="subtitle1" sx={{ fontWeight: 600 }} noWrap>
                    {customLabel || `Relay ${relay}`}
                  </Typography>
                  {customLabel && (
                    <Typography variant="caption" color="text.secondary">
                      Relay {relay}
                    </Typography>
                  )}
                </Stack>
                {isLocked ? (
                  <Chip size="small" icon={<LockOutlinedIcon sx={{ fontSize: 14 }} />} label="Tracker command" />
                ) : dirty ? (
                  <Chip size="small" color="primary" label="Unsaved" />
                ) : pending ? (
                  <Chip size="small" color="success" label="Not sent" />
                ) : null}
              </Stack>

              {nameCell ? nameCell(relay) : null}

              {relay > 2 ? (
                <Typography variant="body2" color="text.secondary">
                  {relay <= 10
                    ? 'Tracker 2 relay (commanded by Relay 2): times are set at the Tracker hardware.'
                    : 'Tracker 1 relay (commanded by Relay 1): times are set at the Tracker hardware.'}
                </Typography>
              ) : isLocked ? (
                <Typography variant="body2" color="text.secondary">
                  {lockedNote}
                </Typography>
              ) : (
                <>
                  {timeField && (
                    <TextField
                      size="small"
                      fullWidth
                      label="Strike time (seconds)"
                      value={settings.current(timeField)}
                      title={settingTitle(settings, timeField)}
                      slotProps={{
                        htmlInput: {
                          inputMode: 'numeric',
                          maxLength: 3,
                          readOnly: !timeField.editable,
                          'aria-label': timeField.name,
                        },
                      }}
                      sx={{
                        '& .MuiInputBase-root': { backgroundColor: settingTone(settings, timeField) },
                      }}
                      onChange={(event) => settings.edit(timeField, event.target.value)}
                    />
                  )}

                  {toneFields.some((t) => t.setting) && (
                    <Stack spacing={1}>
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, display: 'flex', alignItems: 'center' }}>
                        Tone to open<HelpTip of="toneToOpen" />
                      </Typography>
                      <MuiBox sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1.25 }}>
                        {toneFields.map(({ suffix, label, setting }) => (setting ? (
                          <RelayToneSelect
                            key={suffix}
                            settings={settings}
                            setting={setting}
                            label={label}
                            fullWidth
                            invalid={clash.keys.has(setting.key) ? 'Duplicate digit' : undefined}
                          />
                        ) : null))}
                      </MuiBox>
                    </Stack>
                  )}

                  {(rangeFromField || rangeToField) && (
                    <Stack spacing={1}>
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, display: 'flex', alignItems: 'center' }}>
                        Entry code range<HelpTip of="entryCodeRange" />
                      </Typography>
                      <MuiBox sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1.25 }}>
                        {rangeFromField && (
                          <TextField
                            size="small"
                            fullWidth
                            label="From"
                            placeholder="0000"
                            value={settings.current(rangeFromField)}
                            title={settingTitle(settings, rangeFromField)}
                            slotProps={{
                              htmlInput: {
                                inputMode: 'numeric',
                                maxLength: 4,
                                readOnly: !rangeFromField.editable,
                                'aria-label': rangeFromField.name,
                              },
                            }}
                            sx={{
                              '& .MuiInputBase-root': { backgroundColor: settingTone(settings, rangeFromField) },
                            }}
                            onChange={(event) => settings.edit(rangeFromField, event.target.value)}
                          />
                        )}
                        {rangeToField && (
                          <TextField
                            size="small"
                            fullWidth
                            label="To"
                            placeholder="0000"
                            value={settings.current(rangeToField)}
                            title={settingTitle(settings, rangeToField)}
                            slotProps={{
                              htmlInput: {
                                inputMode: 'numeric',
                                maxLength: 4,
                                readOnly: !rangeToField.editable,
                                'aria-label': rangeToField.name,
                              },
                            }}
                            sx={{
                              '& .MuiInputBase-root': { backgroundColor: settingTone(settings, rangeToField) },
                            }}
                            onChange={(event) => settings.edit(rangeToField, event.target.value)}
                          />
                        )}
                      </MuiBox>
                    </Stack>
                  )}

                  {(postalField || rotaryField) && (
                    <Stack spacing={0.75}>
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                        Activated by
                      </Typography>
                      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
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
                              onToggle={(checked) => settings.edit(setting, setBit(settings.current(setting), relay, checked))}
                            />
                          );
                        })}
                      </Stack>
                    </Stack>
                  )}
                </>
              )}
            </Stack>
          </Paper>
        );
      })}
      {rest.length > 0 && <FieldGrid settings={settings} fields={rest} />}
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
  systemFamily?: SystemFamily;
  capabilities?: Partial<GateCapabilities> | null;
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
export function GateSettingsEditor({ settings, view, displayMode = 'single', relayLabels = {}, lockedRelays = {}, relays = [0, 1, 2], nameCell,
  gapi, onReload, systemFamily, capabilities }: GateSettingsEditorProps) {
  const phone = usePhone();
  const is1812 = isSeries1812(capabilities ?? systemFamily) || settings.fields.some((setting) => Boolean(setting.kind));
  const boardInfo = settings.reply?.boardInfo ?? null;
  const maxRelays = capabilities?.maxRelays ?? (is1812 ? 8 : 19);
  const shown = is1812
    ? settings.fields
    : settings.fields.filter((setting) => !DEDICATED_GROUPS.has(setting.group));
  const presentGroups = [...new Set(shown.map((setting) => setting.group))];
  const orderedGroups = is1812
    ? [
        ...SERIES1812_SETTING_GROUPS.filter((group) => presentGroups.includes(group)),
        ...presentGroups.filter((group) => !(SERIES1812_SETTING_GROUPS as readonly string[]).includes(group)),
      ]
    : presentGroups;
  const hiddenDisplay = displayMode === 'single' ? 'Display (8 line)' : 'Display (single line)';
  const wanted = is1812 && view === 'prefs'
    ? orderedGroups
    : orderedGroups.filter((group) => (view === 'display' ? group.startsWith('Display') && group !== hiddenDisplay
      : view === 'relays' ? group === 'Relays' : !group.startsWith('Display') && group !== 'Relays'));
  const clash = wanted.includes('Relays') ? toneClashes(settings, lockedRelays) : { keys: new Set<string>(), lines: [] };
  const schemaErrors = is1812
    ? Object.keys(settings.edits)
        .map((key) => {
          const setting = settings.field(key);
          if (!setting) return undefined;
          const error = validateSettingValue1812(setting, settings.edits[key], maxRelays);
          return error ? `${setting.name}: ${error}` : undefined;
        })
        .filter((msg): msg is string => Boolean(msg))
    : [];
  const blocked = clash.lines.length
    ? 'Two or more tones use the same digit; change the red boxes first'
    : schemaErrors.length
      ? schemaErrors[0]
      : undefined;
  const fwBanners = is1812 ? firmwareBanners1812(boardInfo) : [];

  return (
    <Stack spacing={phone ? 1.5 : 3}>
      {is1812 && capabilities && capabilities.writesEnabled === false && (
        <Alert severity="info">
          Sending changes to this 1812 board is currently disabled on the server. You can still edit and save the working copy.
        </Alert>
      )}
      {fwBanners.map((banner) => (
        <Alert key={banner.message} severity={banner.severity}>
          {banner.message}
        </Alert>
      ))}
      <SettingsBar settings={settings} gapi={gapi} onReload={onReload} blocked={blocked} />
      {view === 'display' ? wanted.map((group) => (
        <Stack key={group} spacing={1.5}>
          <Typography variant="h6" component="h3">{group}</Typography>
          <TableContainer component={Paper} variant="outlined" sx={{ width: 'fit-content', maxWidth: '100%' }}>
            <Table size="small">
              <TableHead>
                <TableRow><TableCell>Setting</TableCell><TableCell>Value</TableCell></TableRow>
              </TableHead>
              <TableBody>
                {shown.filter((setting) => setting.group === group).map((setting) => (
                  <TableRow key={setting.key}>
                    <TableCell>{setting.name}</TableCell>
                    <TableCell><SettingInput settings={settings} setting={setting} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Stack>
      )) : wanted.map((group) => (
        <Stack key={group} spacing={1.5}>
          {view === 'prefs' && <Typography variant="h6" component="h3">{group}</Typography>}
          {group === 'Relays' && clash.lines.length > 0 && (
            <Alert severity="error" role="alert">
              <MuiBox component="strong">Each tone-open digit can be used only once.</MuiBox> Change the red boxes before saving:
              <MuiBox component="ul" sx={{ m: 0, pl: 2.5 }}>
                {clash.lines.map((line) => <li key={line}>{line}</li>)}
              </MuiBox>
            </Alert>
          )}
          {group === 'Relays' && !is1812
            ? (phone
              ? <RelayCards settings={settings} fields={shown.filter((setting) => setting.group === group)} relayLabels={relayLabels} lockedRelays={lockedRelays}
                  relays={relays} nameCell={nameCell} clash={clash} />
              : <RelayTable settings={settings} fields={shown.filter((setting) => setting.group === group)} relayLabels={relayLabels} lockedRelays={lockedRelays}
                  relays={relays} nameCell={nameCell} clash={clash} />)
            : (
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
  systemFamily?: SystemFamily;
  capabilities?: Partial<GateCapabilities> | null;
}

// Gate Settings: board-level settings from the working copy (Series-30 names.bin or 1812 data1812.bin).
export function GateSettingsPage({ gapi, onReload, systemFamily, capabilities }: GateSettingsPageProps) {
  const phone = usePhone();
  const settings = useGateSettings(gapi);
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
        Gate Settings
      </Typography>
      <GateSettingsEditor
        settings={settings}
        view="prefs"
        gapi={gapi}
        onReload={onReload}
        systemFamily={systemFamily}
        capabilities={capabilities}
      />
    </Stack>
  );
}
