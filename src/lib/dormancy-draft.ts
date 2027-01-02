/**
 * @module web/ui/lib/dormancy-draft
 *
 * Pure helpers bridging Web UI board-setting drafts (`GateSettingRow[]` + `current(row)`) onto
 * `@rouing/doorking-protocol/dormancy` and providing codec-accurate relay-scoped clearing (`R-12`).
 */
import {
  collectSettingDormancyNotes,
  type DormantNote,
  type GateCapabilities,
  type SettingDormancyContext,
  type SystemFamily,
} from '@rouing/doorking-protocol/contracts';
import type { GatePrefs, GateSettingRow } from '../types.ts';

export interface DraftDormancyOptions {
  systemFamily: SystemFamily;
  capabilities: GateCapabilities;
  prefs?: SettingDormancyContext['prefs'];
}

export interface PageDormancySettings {
  reply?: { fields: GateSettingRow[] } | null;
  fields: GateSettingRow[];
  current: (row: GateSettingRow) => string;
}

const SECURITY_RELAYS_RE = /^sec([2-9]|[12]\d|30)tz([1-4])Relays$/;
const HOLD_OPEN_RELAY_RE = /^holdOpenRelay([0-9]|1[0-8])$/;

/**
 * Builds a non-secret `key -> current value` map from setting rows using `current(row)`.
 * Secret rows (`row.secret === true`) are strictly omitted so secret values never enter dormancy evaluation.
 */
export function buildDraftSettingsMap(
  fields: readonly GateSettingRow[],
  current: (row: GateSettingRow) => string,
): Record<string, string> {
  const settings: Record<string, string> = {};
  for (const row of fields) {
    if (row.secret) continue;
    settings[row.key] = current(row);
  }
  return settings;
}

/** Constructs a `SettingDormancyContext` from current Web UI draft setting rows. */
export function buildDraftDormancyContext(
  fields: readonly GateSettingRow[],
  current: (row: GateSettingRow) => string,
  opts: DraftDormancyOptions,
): SettingDormancyContext {
  return {
    systemFamily: opts.systemFamily,
    settings: buildDraftSettingsMap(fields, current),
    capabilities: opts.capabilities,
    ...(opts.prefs !== undefined ? { prefs: opts.prefs } : {}),
  };
}

/** Collects deduplicated `DormantNote[]` against live Web UI draft values (`current(row)`). */
export function collectDraftDormancyNotes(
  fields: readonly GateSettingRow[],
  current: (row: GateSettingRow) => string,
  opts: DraftDormancyOptions,
  options?: { keys?: readonly string[] },
): DormantNote[] {
  return collectSettingDormancyNotes(buildDraftDormancyContext(fields, current, opts), options);
}

/**
 * Shared board-settings page helper (`A-9`): evaluates `collectSettingDormancyNotes` against the
 * full board field set using `settings.current(row)` and the gate's capabilities/prefs.
 */
export function collectPageDormancyNotes(
  settings: PageDormancySettings,
  capabilities: GateCapabilities | null,
  prefs?: Pick<GatePrefs, 'tracker' | 'gateConfig'> | null,
  keys?: readonly string[],
): DormantNote[] {
  if (!capabilities) return [];
  const boardFields = settings.reply?.fields ?? settings.fields;
  return collectDraftDormancyNotes(
    boardFields,
    settings.current,
    {
      systemFamily: capabilities.systemFamily,
      capabilities,
      ...(prefs ? { prefs } : {}),
    },
    keys ? { keys } : undefined,
  );
}

/**
 * Clears ONLY relays in `clearableRelays` from a comma-separated relay-number list (`apbRelaysIn` / `apbRelaysOut`),
 * preserving all other stored relay numbers in ascending order.
 * Returns `undefined` for raw unrecognized values (`? (...)`) so they are never clobbered.
 */
export function clearAvailableCsvRelays(
  value: string,
  clearableRelays: ReadonlySet<number>,
): string | undefined {
  if (value.startsWith('? (')) return undefined;
  if (!value.trim()) return '';
  const kept = new Set<number>();
  for (const part of value.split(',')) {
    const trimmed = part.trim();
    if (!/^\d{1,2}$/.test(trimmed)) continue;
    const relay = Number(trimmed);
    if (relay >= 0 && relay <= 18 && !clearableRelays.has(relay)) {
      kept.add(relay);
    }
  }
  return [...kept].sort((a, b) => a - b).join(',');
}

/**
 * Clears ONLY bit positions in `clearableRelays` from a `'0'`/`'1'` position mask
 * (`sec*tz*Relays`, `relayPostalSwitch`, `relayRotaryDial9`), preserving all other relay bits.
 * Returns `undefined` for non-binary or raw unrecognized strings so they are never clobbered.
 */
export function clearAvailableMaskRelays(
  value: string,
  clearableRelays: ReadonlySet<number>,
): string | undefined {
  if (!value) return value;
  if (!/^[01]+$/.test(value)) return undefined;
  let out = '';
  for (let i = 0; i < value.length; i++) {
    out += clearableRelays.has(i) ? '0' : (value[i] ?? '0');
  }
  return out;
}

/**
 * Codec-accurate relay-scoped clearing helper (`R-12`) for selected-relay and transposed Hold-Open fields:
 * - `apbRelaysIn` / `apbRelaysOut`: comma-separated relay-number list
 * - `sec*tz*Relays`, `relayPostalSwitch`, `relayRotaryDial9`: position mask
 * - `holdOpenRelay0..18`: cleared to `'00000000'` ONLY when that relay is in `clearableRelays`
 * Returns `undefined` when the field is not a relay-scoped key, is outside `clearableRelays`, or carries raw unrecognized bytes.
 */
export function clearScopedRelaySetting(
  key: string,
  value: string,
  clearableRelays: ReadonlySet<number>,
): string | undefined {
  if (key === 'apbRelaysIn' || key === 'apbRelaysOut') {
    return clearAvailableCsvRelays(value, clearableRelays);
  }
  if (key === 'relayPostalSwitch' || key === 'relayRotaryDial9' || SECURITY_RELAYS_RE.test(key)) {
    return clearAvailableMaskRelays(value, clearableRelays);
  }
  const holdOpenMatch = HOLD_OPEN_RELAY_RE.exec(key);
  if (holdOpenMatch) {
    const relay = Number(holdOpenMatch[1]);
    return clearableRelays.has(relay) ? '00000000' : undefined;
  }
  return undefined;
}
