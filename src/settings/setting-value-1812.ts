import type { BoardInfo, GateSettingOption, GateSettingRow } from '../types.ts';
import { deviceNumberMax1812, type DevType1812 } from '../panes/resident1812.ts';

const ALL_BULLETS_RE = /^•+$/;
const INT_RE = /^-?\d+$/;
const TIME_RANGE_RE = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/;
const RANGE_SIDE_RE = /^\d{2}:\d{2}$/;
const DATE_RE = /^(\d{2})-(\d{2})$/;
const TIME_RE = /^(\d{1,2}):(\d{2})$/;
const MONTH_DAY_RE = /^(\d{1,2})\/(\d{1,2})$/;
const BIT_MASK_RE = /^[01]+$/;

export const DAY_MASK_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;
export const DAY_MASK_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export const SERIES1812_SETTING_GROUPS = [
  'General',
  'Relays',
  'Time Zones',
  'Hold Open',
  'Call Forward',
  'Do Not Disturb',
  'Holidays',
  'Facility Codes',
  'Flash Codes',
  'Board Email',
  'Email Notifications',
  'Troubleshooting',
] as const;

export const DEV_TYPE_OPTIONS_1812: readonly GateSettingOption[] = [
  { value: 'card', label: 'Card' },
  { value: 'transmitter', label: 'Transmitter' },
  { value: 'access_code', label: 'Access Code' },
  { value: 'other', label: 'Other' },
];

const DEV_TYPES = new Set<string>(DEV_TYPE_OPTIONS_1812.map((option) => option.value));
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

// True when a string contains only bullet mask characters (U+2022).
export function isMaskedSecret(value: string): boolean {
  return value.length > 0 && ALL_BULLETS_RE.test(value);
}

// True when an edit should be kept in the unsaved map; blocks empty clears and masked secret echoes.
export function shouldSubmitSecretEdit(
  setting: Pick<GateSettingRow, 'secret' | 'value'>,
  nextValue: string,
): boolean {
  if (setting.secret && (!nextValue || isMaskedSecret(nextValue))) return false;
  return nextValue !== setting.value;
}

// Return edits with any empty or all-bullet secret values stripped out.
export function stripMaskedSecretEdits(
  fields: readonly Pick<GateSettingRow, 'key' | 'secret'>[],
  edits: Record<string, string>,
): Record<string, string> {
  const secretKeys = new Set(fields.filter((f) => f.secret).map((f) => f.key));
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(edits)) {
    if (secretKeys.has(key) && (!value || isMaskedSecret(value))) continue;
    out[key] = value;
  }
  return out;
}

// Parse a board boolean string ('Yes'/'No') into a boolean.
export function parseBool1812(value: string): boolean {
  return value.trim().toLowerCase() === 'yes';
}

// Format a boolean into the locked wire encoding ('Yes'/'No').
export function formatBool1812(checked: boolean): 'Yes' | 'No' {
  return checked ? 'Yes' : 'No';
}

// Parse 'HH:MM-HH:MM' into start and end time strings. While the first of the two times is being
// entered the other side is still missing and stays blank.
export function parseTimeRange1812(value: string): { start: string; end: string } {
  const [start = '', end = ''] = value.trim().split('-');
  return {
    start: RANGE_SIDE_RE.test(start) ? start : '',
    end: RANGE_SIDE_RE.test(end) ? end : '',
  };
}

// Format start and end time strings into 'HH:MM-HH:MM' (or '' when both blank).
export function formatTimeRange1812(start: string, end: string): string {
  const s = start.trim();
  const e = end.trim();
  if (!s && !e) return '';
  return `${s}-${e}`;
}

// Validate a 'HH:MM-HH:MM' 24-hour time range string.
export function validateTimeRange1812(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const match = TIME_RANGE_RE.exec(trimmed);
  if (!match) return 'Enter both start and end times (HH:MM-HH:MM).';
  const [sh, sm, eh, em] = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
  if (sh > 23 || sm > 59 || eh > 23 || em > 59) return 'Times must be between 00:00 and 23:59.';
  return undefined;
}

// Parse a 7-char 'SMTWTFS' mask (with '-' for clear) into 7 booleans.
export function parseDayMask1812(value: string): boolean[] {
  return DAY_MASK_LETTERS.map((letter, i) => value[i] === letter);
}

// Format 7 booleans into the locked 7-char 'SMTWTFS' mask (using '-' for clear).
export function formatDayMask1812(days: readonly boolean[]): string {
  return DAY_MASK_LETTERS.map((letter, i) => (days[i] ? letter : '-')).join('');
}

// Toggle a single day (0=Sunday..6=Saturday) in a 'SMTWTFS' mask.
export function toggleDayMask1812(value: string, dayIndex: number): string {
  const days = parseDayMask1812(value);
  if (dayIndex < 0 || dayIndex >= days.length) return formatDayMask1812(days);
  days[dayIndex] = !days[dayIndex];
  return formatDayMask1812(days);
}

// Validate a 'SMTWTFS' 7-char day mask string.
export function validateDayMask1812(value: string): string | undefined {
  if (!value) return undefined;
  if (value.length !== 7) return 'Day mask must have 7 characters (SMTWTFS).';
  for (let i = 0; i < 7; i++) {
    if (value[i] !== '-' && value[i] !== DAY_MASK_LETTERS[i]) {
      return `Invalid day flag at position ${i + 1}; expected "${DAY_MASK_LETTERS[i]}" or "-".`;
    }
  }
  return undefined;
}

// Parse comma-separated relay indices (e.g. '0,2,5') into sorted unique numbers.
export function parseRelayMask1812(value: string, maxRelays = 8): number[] {
  const trimmed = value.trim();
  if (!trimmed) return [];
  const seen = new Set<number>();
  for (const part of trimmed.split(',')) {
    const token = part.trim();
    if (!INT_RE.test(token)) continue;
    const index = Number(token);
    if (index >= 0 && index < maxRelays) seen.add(index);
  }
  return [...seen].sort((a, b) => a - b);
}

// Format relay indices into ascending comma-separated string ('' for none).
export function formatRelayMask1812(relays: readonly number[], maxRelays = 8): string {
  const seen = new Set<number>();
  for (const index of relays) {
    if (Number.isInteger(index) && index >= 0 && index < maxRelays) seen.add(index);
  }
  return [...seen].sort((a, b) => a - b).join(',');
}

// Toggle a relay index in a relayMask string.
export function toggleRelayMask1812(value: string, relay: number, maxRelays = 8): string {
  const list = parseRelayMask1812(value, maxRelays);
  const next = list.includes(relay) ? list.filter((r) => r !== relay) : [...list, relay];
  return formatRelayMask1812(next, maxRelays);
}

// Validate a relayMask string against maxRelays.
export function validateRelayMask1812(value: string, maxRelays = 8): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  for (const part of trimmed.split(',')) {
    const token = part.trim();
    if (!INT_RE.test(token)) return `Relays must be numbers from 0 to ${maxRelays - 1}.`;
    const index = Number(token);
    if (index < 0 || index >= maxRelays)
      return `Relay ${index} is out of range (0–${maxRelays - 1}).`;
  }
  return undefined;
}

// Validate a 24-hour 'HH:MM' time string (or blank).
export function validateTime(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const match = TIME_RE.exec(trimmed);
  if (!match) return 'Use HH:MM format (00:00–23:59).';
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return 'Time must be between 00:00 and 23:59.';
  return undefined;
}

// Validate a 'M/D' month/day string (or blank).
export function validateMonthDay(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const match = MONTH_DAY_RE.exec(trimmed);
  if (!match) return 'Use M/D format (for example, 7/4).';
  const month = Number(match[1]);
  const day = Number(match[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return 'Month must be between 1 and 12 and day must be between 1 and 31.';
  }
  return undefined;
}

// Validate a binary bit mask string of '0'/'1' characters (or blank).
export function validateBitMask(value: string): string | undefined {
  if (!value) return undefined;
  if (!BIT_MASK_RE.test(value)) return 'Use only 0 and 1.';
  return undefined;
}

// Validate a comma-separated list of floor numbers 1..64 (or blank).
export function validateFloorMask(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  for (const part of trimmed.split(',')) {
    const token = part.trim();
    if (!token) continue;
    if (!INT_RE.test(token)) return 'Floors must be whole numbers from 1 to 64.';
    const floor = Number(token);
    if (floor < 1 || floor > 64) return 'Floors must be between 1 and 64.';
  }
  return undefined;
}

// Validate a recurring holiday/flash date string ('MM-DD' or blank).
export function validateDate1812(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const match = DATE_RE.exec(trimmed);
  if (!match) return 'Use MM-DD format (for example, 07-04).';
  const month = Number(match[1]);
  const day = Number(match[2]);
  const maxDay = DAYS_IN_MONTH[month - 1];
  if (maxDay === undefined) return 'Month must be between 01 and 12.';
  if (day < 1 || day > maxDay) return `Day must be between 01 and ${maxDay} for month ${match[1]}.`;
  return undefined;
}

// Parse '<devType>:<deviceNumber>' (or '') into structured fields.
export function parseDevice1812(value: string): {
  devType: DevType1812 | '';
  deviceNumber: string;
} {
  const trimmed = value.trim();
  if (!trimmed) return { devType: '', deviceNumber: '' };
  const colon = trimmed.indexOf(':');
  if (colon <= 0) return { devType: '', deviceNumber: trimmed };
  const rawType = trimmed.slice(0, colon).trim();
  const number = trimmed.slice(colon + 1).trim();
  if (!DEV_TYPES.has(rawType)) return { devType: '', deviceNumber: number };
  return { devType: rawType as DevType1812, deviceNumber: number };
}

// Format a device type and number into '<devType>:<deviceNumber>' (or '').
export function formatDevice1812(devType: string, deviceNumber: string): string {
  const type = devType.trim();
  const num = deviceNumber.trim();
  if (!type && !num) return '';
  return `${type}:${num}`;
}

// Validate a '<devType>:<deviceNumber>' string (or '').
export function validateDevice1812(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const colon = trimmed.indexOf(':');
  if (colon <= 0) return 'Choose a device type and enter a device number.';
  const rawType = trimmed.slice(0, colon).trim();
  const number = trimmed.slice(colon + 1).trim();
  if (!DEV_TYPES.has(rawType)) return `Unknown device type "${rawType}".`;
  if (!/^\d+$/.test(number)) return 'Device number must be a whole number.';
  const num = Number(number);
  const max = deviceNumberMax1812(rawType as DevType1812);
  if (num < 0 || num > max)
    return `Device number must be between 0 and ${max} for ${rawType.replace('_', ' ')}.`;
  return undefined;
}

// Validate any schema-driven GateSettingRow value according to its kind and bounds.
export function validateSettingValue1812(
  setting: GateSettingRow,
  value: string,
  maxRelays = 8,
): string | undefined {
  if (!setting.editable) return undefined;
  if (setting.secret && isMaskedSecret(value)) return undefined;
  if (value === setting.value && value.startsWith('? (')) return undefined;

  switch (setting.kind) {
    case 'text': {
      if (setting.maxLength !== null && value.length > setting.maxLength) {
        return `Must be at most ${setting.maxLength} characters.`;
      }
      return undefined;
    }
    case 'number': {
      const trimmed = value.trim();
      if (!trimmed) return undefined;
      if (!INT_RE.test(trimmed)) return 'Enter a whole number.';
      if (value === setting.value) return undefined;
      const num = Number(trimmed);
      if (setting.min !== undefined && num < setting.min) {
        return `Must be at least ${setting.min}.`;
      }
      if (setting.max !== undefined && num > setting.max) {
        return `Must be at most ${setting.max}.`;
      }
      return undefined;
    }
    case 'bool': {
      const lower = value.trim().toLowerCase();
      if (lower === 'yes' || lower === 'no') return undefined;
      return 'Must be Yes or No.';
    }
    case 'enum': {
      if (!setting.options?.length) return undefined;
      if (setting.options.some((option) => option.value === value)) return undefined;
      return 'Choose one of the listed options.';
    }
    case 'timeRange':
      return validateTimeRange1812(value);
    case 'dayMask':
      return validateDayMask1812(value);
    case 'relayMask':
      return validateRelayMask1812(value, maxRelays);
    case 'date':
      return validateDate1812(value);
    case 'device':
      return validateDevice1812(value);
    case 'time':
      return validateTime(value);
    case 'monthDay':
      return validateMonthDay(value);
    case 'bitMask':
      return validateBitMask(value);
    case 'floorMask':
      return validateFloorMask(value);
  }
}

export interface FirmwareBanner {
  severity: 'warning' | 'info';
  message: string;
}

// Build top-level firmware compatibility banners from server-provided `boardInfo.notices`.
export function firmwareBanners1812(boardInfo?: BoardInfo | null): FirmwareBanner[] {
  return (boardInfo?.notices ?? []).map(({ severity, message }) => ({ severity, message }));
}

// Return a plain-English firmware note for an individual setting row, or undefined if compatible.
export function settingFirmwareNotice(
  setting: Pick<GateSettingRow, 'minFwRev' | 'maxFwRev'>,
  boardInfo?: BoardInfo | null,
): string | undefined {
  if (!boardInfo) return undefined;
  if (setting.minFwRev !== undefined && boardInfo.fwRev < setting.minFwRev) {
    return `Requires firmware ${setting.minFwRev} or newer (board is on ${boardInfo.fwRev}).`;
  }
  if (setting.maxFwRev !== undefined && boardInfo.fwRev > setting.maxFwRev) {
    return `For firmware ${setting.maxFwRev} or older (board is on ${boardInfo.fwRev}).`;
  }
  return undefined;
}

/**
 * Tone-open settings whose digit another tone also uses, and one line per clashing digit.
 * On 1812 gates, only active relays `0..(1 + expansionRelayCount)` are checked, and only when a tone field or
 * `expansionRelayCount` is in pending edits.
 */
export function toneClashes(
  settings: {
    fields: readonly GateSettingRow[];
    current: (setting: GateSettingRow) => string;
    edits: Record<string, string>;
    field: (key: string) => GateSettingRow | undefined;
  },
  locked: Record<number, string>,
  is1812 = false,
): { keys: Set<string>; lines: string[] } {
  if (is1812) {
    const editedKeys = Object.keys(settings.edits);
    const touchesToneOrCount =
      editedKeys.includes('expansionRelayCount') ||
      editedKeys.some((key) => key.startsWith('relay') && key.includes('Tone'));
    if (!touchesToneOrCount) return { keys: new Set<string>(), lines: [] };
  }
  const expField = is1812 ? settings.field('expansionRelayCount') : undefined;
  const rawExp = expField ? Number(settings.current(expField).trim()) : NaN;
  const expansion = Number.isInteger(rawExp) && rawExp >= 0 ? Math.min(rawExp, 6) : 6;
  const maxActiveRelay = is1812 ? 1 + expansion : Infinity;

  const uses = new Map<string, GateSettingRow[]>();
  for (const setting of settings.fields) {
    const match = /^relay(\d)Tone/.exec(setting.key);
    const v = settings.current(setting).trim();
    if (!match || !v) continue;
    const relayIdx = Number(match[1]);
    if (locked[relayIdx] || relayIdx > maxActiveRelay) continue;
    uses.set(v, [...(uses.get(v) || []), setting]);
  }
  const clashes = [...uses].filter(([, list]) => list.length > 1);
  return {
    keys: new Set(clashes.flatMap(([, list]) => list.map((setting) => setting.key))),
    lines: clashes.map(
      ([digit, list]) =>
        `Digit ${digit}: ${list.map((setting) => setting.name.replace(' tone open: ', ' ')).join(', ')}`,
    ),
  };
}
