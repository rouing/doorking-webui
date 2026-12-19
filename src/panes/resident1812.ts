import Papa from 'papaparse';
import type { ResidentRow, ResidentsReply, SendPreview, SystemFamily } from '../types.ts';

export type DevType1812 = 'card' | 'transmitter' | 'access_code' | 'other';
export type RelayMode1812 = 'momentary' | 'hold';

export const RESIDENT_DIR_SLOTS_1812 = 50;
export const RESIDENT_SLOT_COUNT_1812 = 100;
export const PHONE_MIN_DIR_CODE_1812 = 24;
export const PHONE_MIN_SLOT_1812 = PHONE_MIN_DIR_CODE_1812 - 1;
export const PHONE_MAX_LENGTH_1812 = 20;
export const NAME_MAX_LENGTH_1812 = 15;
export const MAX_DEVICE_CARD_TX_1812 = 65535;
export const MAX_DEVICE_CODE_OTHER_1812 = 16777214;
export const DEFAULT_ENTRY_CODE_DIGITS_1812 = 5;

export const DEV_TYPES_1812: readonly DevType1812[] = ['card', 'transmitter', 'access_code', 'other'];
export const DEV_TYPE_LABELS_1812: Record<DevType1812, string> = {
  card: 'Card',
  transmitter: 'Transmitter',
  access_code: 'Access code',
  other: 'Other',
};
export const TIME_ZONES_1812 = [0, 1, 2, 3, 4, 5, 6] as const;

const PHONE_PATTERN_1812 = /^[0-9*#,\-()]*$/;
const WEAK_ENTRY_CODES_1812: Record<string, true> = {
  '00001': true,
  '10000': true,
  '20000': true,
  '12340': true,
  '54321': true,
  '13579': true,
  '24680': true,
  '02468': true,
  '97531': true,
  '12121': true,
  '01010': true,
};

export interface ImportRow1812 {
  directoryCode?: string;
  deviceOnly?: boolean;
  name?: string;
  phone?: string;
  devType?: DevType1812 | '';
  deviceNumber?: string;
  timeZones?: number[];
  relayMode?: RelayMode1812;
  note?: string;
  rawTimeZones?: string;
  rawDevType?: string;
  rawRelayMode?: string;
}

// Determines whether a residents API reply (or explicit gate family) represents a 1812 gate.
export function is1812ResidentsList(
  list: ResidentsReply | null | undefined,
  systemFamily?: SystemFamily | null,
): boolean {
  if (systemFamily === 'series1812') return true;
  if (systemFamily === 'series30') return false;
  if (!list) return false;
  if ('systemFamily' in list && list.systemFamily === 'series1812') return true;
  if (list.rows.some((r) => (
    r.slotIndex !== undefined
    || r.deviceOnly !== undefined
    || r.dirCodeByte !== undefined
    || r.type === 'Device'
    || r.devType !== undefined
  ))) return true;
  return list.emptyCodes.some((code) => /^dev-\d+$/i.test(code));
}

// Formats a canonical 1812 slot key (`'01'..'50'` for `0..49`, `'dev-51'..'dev-100'` for `50..99`).
export function slotKey1812(slot: number): string {
  if (!Number.isInteger(slot) || slot < 0 || slot >= RESIDENT_SLOT_COUNT_1812) {
    throw new Error(`1812 slot index must be 0..${RESIDENT_SLOT_COUNT_1812 - 1} (got ${slot}).`);
  }
  if (slot < RESIDENT_DIR_SLOTS_1812) return String(slot + 1).padStart(2, '0');
  return `dev-${slot + 1}`;
}

// Parses a 1812 slot index (`0..99`) or key (`'01'..'50'`, `'1'..'50'`, `'dev-51'..'dev-100'`). Returns `null` if invalid.
export function parseSlotKey1812(raw: string | number): number | null {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 0 || raw >= RESIDENT_SLOT_COUNT_1812) return null;
    return raw;
  }
  const text = String(raw ?? '').trim().toLowerCase();
  const devMatch = /^dev-(\d{1,3})$/.exec(text);
  if (devMatch) {
    const number = Number(devMatch[1]);
    if (number >= RESIDENT_DIR_SLOTS_1812 + 1 && number <= RESIDENT_SLOT_COUNT_1812) return number - 1;
    return null;
  }
  const dirMatch = /^(\d{1,2})$/.exec(text);
  if (dirMatch) {
    const number = Number(dirMatch[1]);
    if (number >= 1 && number <= RESIDENT_DIR_SLOTS_1812) return number - 1;
  }
  return null;
}

// True when a slot index or key refers to a device-only slot (`50..99` / `dev-51..dev-100`).
export function isDeviceOnlySlot1812(slotOrKey: string | number): boolean {
  const slot = parseSlotKey1812(slotOrKey);
  return slot !== null && slot >= RESIDENT_DIR_SLOTS_1812;
}

// True when a slot index or key supports a phone number (`DirCode 24..50`).
export function phoneAllowedForSlot1812(slotOrKey: string | number): boolean {
  const slot = parseSlotKey1812(slotOrKey);
  return slot !== null && slot >= PHONE_MIN_SLOT_1812 && slot < RESIDENT_DIR_SLOTS_1812;
}

// Validates a 1812 resident/device name, mirroring `api/src/residents-1812.ts`.
export function validateName1812(name: string, deviceOnly: boolean): string | null {
  if (name.length > NAME_MAX_LENGTH_1812) return `Name must be at most ${NAME_MAX_LENGTH_1812} characters.`;
  if (!deviceOnly && !name.trim()) return 'A name is required.';
  return null;
}

// Validates a 1812 phone number against the slot range, length, and allowed characters.
export function validatePhone1812(phone: string, slotOrKey: string | number): string | null {
  const trimmed = phone.trim();
  if (!trimmed) return null;
  const slot = parseSlotKey1812(slotOrKey);
  if (slot === null) return `Invalid 1812 directory code "${slotOrKey}". Use 01..50 or dev-51..dev-100.`;
  if (slot >= RESIDENT_DIR_SLOTS_1812) return `Device-only slot ${slotKey1812(slot)} cannot store a phone number.`;
  if (slot < PHONE_MIN_SLOT_1812) {
    return `Phone numbers are only supported on directory codes ${PHONE_MIN_DIR_CODE_1812}..${RESIDENT_DIR_SLOTS_1812} (slot ${slotKey1812(slot)} cannot have a phone number).`;
  }
  if (trimmed.length > PHONE_MAX_LENGTH_1812) return `Phone number must be at most ${PHONE_MAX_LENGTH_1812} characters.`;
  if (!PHONE_PATTERN_1812.test(trimmed)) return 'Phone number may only contain digits and * # , - ( ).';
  return null;
}

// Maximum numeric value allowed for a 1812 device type.
export function deviceNumberMax1812(devType: DevType1812): number {
  return devType === 'card' || devType === 'transmitter' ? MAX_DEVICE_CARD_TX_1812 : MAX_DEVICE_CODE_OTHER_1812;
}

// Validates a 1812 device number string against its `devType` range, mirroring `parseDeviceNumber1812`.
export function validateDeviceNumber1812(devType: DevType1812 | '', raw: string): string | null {
  const trimmed = raw.trim();
  if (!devType || !trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return `Device number "${trimmed}" must be digits only.`;
  const value = Number(trimmed);
  const max = deviceNumberMax1812(devType);
  if (!Number.isSafeInteger(value) || value < 0 || value > max) {
    return `Device number for ${devType} must be 0..${max} (got ${trimmed}).`;
  }
  return null;
}

// Formats a valid 1812 device number (`access_code`/`other` zero-padded to `entryCodeDigits`, default 5).
export function formatDeviceNumber1812(
  devType: DevType1812 | '',
  raw: string,
  entryCodeDigits = DEFAULT_ENTRY_CODE_DIGITS_1812,
): string {
  const trimmed = raw.trim();
  if (!devType || !trimmed || !/^\d+$/.test(trimmed)) return trimmed;
  if (devType === 'access_code' || devType === 'other') return trimmed.padStart(entryCodeDigits, '0');
  return String(Number(trimmed));
}

// Validates 1812 `T0..T6` mutual exclusion (`T0` excludes `T1..T6`; `T1`/`T2` excludes `T3..T6`).
export function validateTimeZones1812(timeZones: readonly number[]): string | null {
  const seen = new Set<number>();
  for (const tz of timeZones) {
    if (!Number.isInteger(tz) || tz < 0 || tz > 6) return `Time zone index must be 0..6 (got ${tz}).`;
    if (seen.has(tz)) return `Duplicate time zone index T${tz}.`;
    seen.add(tz);
  }
  if (seen.has(0) && seen.size > 1) return 'T0 cannot be combined with T1..T6.';
  const hasT12 = seen.has(1) || seen.has(2);
  const hasT36 = seen.has(3) || seen.has(4) || seen.has(5) || seen.has(6);
  if (hasT12 && hasT36) return 'T1/T2 cannot be combined with T3..T6.';
  return null;
}

// Toggles a `T0..T6` chip while automatically clearing mutually exclusive time zones.
export function toggleTimeZone1812(current: readonly number[], tz: number): number[] {
  if (current.includes(tz)) return current.filter((item) => item !== tz).sort((a, b) => a - b);
  if (tz === 0) return [0];
  if (tz === 1 || tz === 2) {
    return [...new Set([...current.filter((item) => item === 1 || item === 2), tz])].sort((a, b) => a - b);
  }
  return [...new Set([...current.filter((item) => item >= 3 && item <= 6), tz])].sort((a, b) => a - b);
}

// True when a populated resident slot's raw DirCode byte does not match `slotIndex + 1`.
export function hasDirCodeAnomaly1812(row: Pick<ResidentRow, 'slotIndex' | 'dirCodeByte' | 'deviceOnly'>): boolean {
  if (row.deviceOnly || row.slotIndex === undefined || row.dirCodeByte === undefined) return false;
  return row.dirCodeByte !== row.slotIndex + 1;
}

// True when an 1812 resident/device row is empty (device-only transmitters/other devices are populated).
export function isEmptySlot1812Row(row: ResidentRow): boolean {
  return !row.name && !row.phone && !row.entryCode && !row.devType && !row.deviceNumber && !(row.cards && row.cards.length);
}

// True when a generated access code is weak/predictable (all same, palindrome, sequential run, or common pattern).
export function isWeakEntryCode1812(code: string, digits = DEFAULT_ENTRY_CODE_DIGITS_1812): boolean {
  if (code.length !== digits || !/^\d+$/.test(code)) return true;
  if (digits === 5 && Object.hasOwn(WEAK_ENTRY_CODES_1812, code)) return true;
  if (new Set(code).size === 1) return true;
  const reversed = [...code].reverse().join('');
  if (code === reversed) return true;
  if (digits >= 4) {
    for (let i = 0; i <= code.length - 4; i++) {
      if (code[i] === code[i + 1] && code[i + 1] === code[i + 2] && code[i + 2] === code[i + 3]) return true;
    }
  }
  const nums = [...code].map(Number);
  const ascending = nums.every((digit, i) => i === 0 || digit === nums[i - 1] + 1);
  const descending = nums.every((digit, i) => i === 0 || digit === nums[i - 1] - 1);
  return ascending || descending;
}

// Generates a cryptographically random access code of `digits` length (default 5 for 1812), avoiding collisions and weak codes.
export function generateEntryCode1812(
  usedCodes: Iterable<string>,
  digits = DEFAULT_ENTRY_CODE_DIGITS_1812,
): string {
  const space = 10 ** digits;
  const taken = new Set<string>();
  for (const raw of usedCodes) {
    const clean = String(raw ?? '').replace(/\D/g, '');
    if (clean) taken.add(clean.padStart(digits, '0'));
  }
  const randomBuf = new Uint32Array(1);
  for (let attempt = 0; attempt < 500; attempt++) {
    globalThis.crypto.getRandomValues(randomBuf);
    const candidate = String(randomBuf[0] % space).padStart(digits, '0');
    if (!taken.has(candidate) && !isWeakEntryCode1812(candidate, digits)) return candidate;
  }
  for (let n = 0; n < space; n++) {
    const candidate = String(n).padStart(digits, '0');
    if (!taken.has(candidate) && !isWeakEntryCode1812(candidate, digits)) return candidate;
  }
  for (let n = 0; n < space; n++) {
    const candidate = String(n).padStart(digits, '0');
    if (!taken.has(candidate)) return candidate;
  }
  throw new Error(`No unused ${digits}-digit entry codes remain.`);
}

// Parses a `T0,T1` or `0 1 2` time-zone cell from CSV. Returns `{ value, error }`.
export function parseTimeZonesCell1812(raw: string): { value: number[]; error: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: [], error: null };
  const parts = trimmed.split(/[\s,;|]+/).filter(Boolean);
  const out: number[] = [];
  for (const part of parts) {
    const match = /^t?([0-6])$/i.exec(part);
    if (!match) return { value: [], error: `Invalid time zone "${part}". Use T0..T6.` };
    out.push(Number(match[1]));
  }
  const tzError = validateTimeZones1812(out);
  if (tzError) return { value: [], error: tzError };
  return { value: out, error: null };
}

function normalizeDevTypeCell(raw: string): DevType1812 | '' | null {
  const clean = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!clean) return '';
  if (clean === 'card' || clean === 'transmitter' || clean === 'access_code' || clean === 'other') return clean;
  if (clean === 'accesscode' || clean === 'code' || clean === 'entry_code') return 'access_code';
  if (clean === 'tx' || clean === 'remote') return 'transmitter';
  return null;
}

// Parses CSV text into 1812 import rows, preserving raw invalid values so preview surfaces exact errors.
export function parseImportCsv1812(text: string): ImportRow1812[] {
  const parsed = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
  const rows = (parsed.data || []).map((row) => row.map((cell) => String(cell ?? '').trim()));
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const col = (...names: string[]) => {
    for (const candidate of names) {
      const idx = headers.indexOf(candidate);
      if (idx >= 0) return idx;
    }
    return -1;
  };
  const codeCol = col('directorycode', 'dir', 'code', 'slot');
  const deviceOnlyCol = col('deviceonly', 'devonly');
  const nameCol = col('name', 'resident');
  const phoneCol = col('phone', 'phonenumber');
  const devTypeCol = col('devtype', 'devicetype', 'credentialtype');
  const deviceCol = col('devicenumber', 'device', 'card', 'cards');
  const entryCol = col('entrycode', 'ent');
  const tzCol = col('timezones', 'timezone', 'tz');
  const modeCol = col('relaymode', 'mode', 'morh');
  const noteCol = col('residentnotes', 'note', 'notes');

  const out: ImportRow1812[] = [];
  for (const cells of rows.slice(1)) {
    const directoryCode = codeCol >= 0 ? cells[codeCol] || '' : '';
    const name = nameCol >= 0 ? cells[nameCol] || '' : '';
    const rawDevNumber = deviceCol >= 0 ? cells[deviceCol] || '' : '';
    const rawEntryCode = entryCol >= 0 ? cells[entryCol] || '' : '';
    if (!directoryCode && !name && !rawDevNumber && !rawEntryCode) continue;

    const deviceOnlyText = deviceOnlyCol >= 0 ? (cells[deviceOnlyCol] || '').toLowerCase() : '';
    const deviceOnly = deviceOnlyText === 'y' || deviceOnlyText === 'yes' || deviceOnlyText === 'true' || deviceOnlyText === '1'
      ? true
      : (directoryCode ? isDeviceOnlySlot1812(directoryCode) : false);

    const rawDevType = devTypeCol >= 0 ? cells[devTypeCol] || '' : '';
    const normalizedType = rawDevType ? normalizeDevTypeCell(rawDevType) : '';
    let devType: DevType1812 | '' = normalizedType || '';
    let deviceNumber = rawDevNumber;
    if (!devType && !rawDevNumber && rawEntryCode) {
      devType = 'access_code';
      deviceNumber = rawEntryCode;
    }
    if (!devType && rawDevNumber && devTypeCol < 0) devType = 'card';

    const rawTimeZones = tzCol >= 0 ? cells[tzCol] || '' : '';
    const tzParsed = parseTimeZonesCell1812(rawTimeZones);
    const rawRelayMode = modeCol >= 0 ? cells[modeCol] || '' : '';
    const relayModeLower = rawRelayMode.trim().toLowerCase();
    const relayMode: RelayMode1812 | undefined = relayModeLower === 'momentary' || relayModeLower === 'hold'
      ? relayModeLower
      : undefined;

    out.push({
      ...(directoryCode && { directoryCode }),
      ...(deviceOnly && { deviceOnly: true }),
      ...(name && { name }),
      ...(phoneCol >= 0 && cells[phoneCol] && { phone: cells[phoneCol] }),
      ...(devType && { devType }),
      ...(deviceNumber && { deviceNumber }),
      ...(tzParsed.value.length > 0 && { timeZones: tzParsed.value }),
      ...(relayMode && { relayMode }),
      ...(noteCol >= 0 && cells[noteCol] && { note: cells[noteCol] }),
      ...(rawTimeZones && { rawTimeZones }),
      ...(rawDevType && normalizedType === null && { rawDevType }),
      ...(rawRelayMode && !relayMode && { rawRelayMode }),
    });
  }
  return out;
}

// Validates a parsed 1812 import row against slot, phone, device, time-zone, and relay-mode rules.
export function validateImportRow1812(row: ImportRow1812): string | null {
  let slot: number | null = null;
  if (row.directoryCode) {
    slot = parseSlotKey1812(row.directoryCode);
    if (slot === null) return `Invalid 1812 directory code "${row.directoryCode}". Use 01..50 or dev-51..dev-100.`;
  }
  const deviceOnly = slot !== null ? slot >= RESIDENT_DIR_SLOTS_1812 : Boolean(row.deviceOnly);
  if (row.name !== undefined || !deviceOnly) {
    const nameErr = validateName1812(row.name || '', deviceOnly);
    if (nameErr) return nameErr;
  }
  if (row.phone) {
    if (slot === null) return 'Phone number requires an explicit directory code (24..50).';
    const phoneErr = validatePhone1812(row.phone, slot);
    if (phoneErr) return phoneErr;
  }
  if (row.rawDevType) {
    return `Invalid device type "${row.rawDevType}". Expected card, transmitter, access_code, or other.`;
  }
  if (row.devType && row.deviceNumber) {
    const devErr = validateDeviceNumber1812(row.devType, row.deviceNumber);
    if (devErr) return devErr;
  }
  if (row.rawTimeZones) {
    const tzErr = parseTimeZonesCell1812(row.rawTimeZones).error;
    if (tzErr) return tzErr;
  }
  if (row.timeZones) {
    const tzErr = validateTimeZones1812(row.timeZones);
    if (tzErr) return tzErr;
  }
  if (row.rawRelayMode) {
    return `Invalid relay mode "${row.rawRelayMode}". Expected momentary or hold.`;
  }
  if (deviceOnly && !(row.name || '').trim() && !(row.devType && row.deviceNumber)) {
    return 'A device-only slot requires a device number or name.';
  }
  return null;
}

// Strips client-only validation metadata before posting 1812 rows to `POST /residents/import`.
export function toApiImportRow1812(row: ImportRow1812): Record<string, unknown> {
  return {
    ...(row.directoryCode && { directoryCode: row.directoryCode }),
    ...(row.deviceOnly && { deviceOnly: true }),
    ...(row.name !== undefined && { name: row.name }),
    ...(row.phone !== undefined && { phone: row.phone }),
    ...(row.devType !== undefined && { devType: row.devType }),
    ...(row.deviceNumber !== undefined && { deviceNumber: row.deviceNumber }),
    ...(row.timeZones !== undefined && { timeZones: row.timeZones }),
    ...(row.relayMode !== undefined && { relayMode: row.relayMode }),
    ...(row.note !== undefined && { note: row.note }),
  };
}

// True when a `SendPreview` belongs to a 1812 gate (`data1812.bin`) rather than Series-30 (`names.bin`).
export function is1812SendPreview(preview: SendPreview, systemFamily?: SystemFamily | null): boolean {
  if (systemFamily === 'series1812') return true;
  if (systemFamily === 'series30') return false;
  return Object.keys(preview.changedBlocks || {}).some((file) => file.toLowerCase().includes('1812'));
}

export interface DuplicateEntry {
  kind: string;
  value: string;
  devType?: DevType1812;
  holders: string[];
  text: string;
}

// Canonical lookup key for 1812 duplicate device matching (ignores leading-zero drift).
export function deviceDuplicateKey1812(devType: DevType1812, value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return /^\d+$/.test(trimmed) ? `${devType}:${Number(trimmed)}` : `${devType}:${trimmed}`;
}

// Indexes API duplicate entries across Series-30 kinds and 1812 `kind: 'device'` rows.
export function indexDuplicates(duplicates: readonly DuplicateEntry[] | undefined): {
  directoryCode: Set<string>;
  entryCode: Set<string>;
  card: Set<string>;
  device: Set<string>;
} {
  const directoryCode = new Set<string>();
  const entryCode = new Set<string>();
  const card = new Set<string>();
  const device = new Set<string>();
  for (const duplicate of duplicates || []) {
    if (duplicate.kind === 'directoryCode') { directoryCode.add(duplicate.value); continue; }
    if (duplicate.kind === 'entryCode') { entryCode.add(duplicate.value); continue; }
    if (duplicate.kind === 'card') { card.add(duplicate.value); continue; }
    if (duplicate.kind === 'device' && duplicate.devType) {
      const key = deviceDuplicateKey1812(duplicate.devType, duplicate.value);
      if (key) device.add(key);
    }
  }
  return { directoryCode, entryCode, card, device };
}

// Removes the active row's own entry/access code from the collision set without dropping matching card/transmitter numbers.
export function excludeOwnEntryCode(
  usedEntryCodes: string[],
  resident: Pick<ResidentRow, 'devType' | 'deviceNumber' | 'entryCode'> | null | undefined,
  is1812: boolean,
): string[] {
  if (!resident) return usedEntryCodes;
  const own = is1812
    ? (resident.devType === 'access_code' ? resident.deviceNumber : undefined)
    : resident.entryCode;
  if (!own) return usedEntryCodes;
  return usedEntryCodes.filter((code) => code !== own);
}
