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
import { reconcileLockedBitfield } from './prefs-forms.ts';

export interface DraftDormancyOptions {
  systemFamily: SystemFamily;
  capabilities: GateCapabilities;
  prefs?: SettingDormancyContext['prefs'];
}

export interface PageDormancySettings {
  reply?: { fields: GateSettingRow[] } | null;
  /** Relays from the settings reply; empty until it loads. */
  openableRelays: readonly number[];
  fields: GateSettingRow[];
  current: (row: GateSettingRow) => string;
}

const SECURITY_RELAYS_RE = /^sec([2-9]|[12]\d|30)tz([1-4])Relays$/;
const HOLD_OPEN_RELAY_RE = /^holdOpenRelay([0-9]|1[0-8])$/;
const SINGLE_RELAY_RE = /^(?:holdOpenRelay(\d+)|relay(\d+)Elevators)$/;

/**
 * Builds a non-secret `key -> current value` map from setting rows using `current(row)`.
 * Secret rows (`row.secret === true`) are strictly omitted so secret values never enter dormancy evaluation.
 * An erased 1812 `emailDisabled` byte counts as disabled, matching the server's dormancy projection.
 */
export function buildDraftSettingsMap(
  fields: readonly GateSettingRow[],
  current: (row: GateSettingRow) => string,
): Record<string, string> {
  const settings: Record<string, string> = {};
  for (const row of fields) {
    if (row.secret) continue;
    const value = current(row);
    settings[row.key] = row.key === 'emailDisabled' && value === '? (0xff)' ? '1' : value;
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
  const relays = settings.openableRelays;
  // Tracker state from the settings reply matches the relays the page shows; `prefs` can be older.
  const tracker1 = relays.some((relay) => relay >= 11);
  const tracker2 = relays.some((relay) => relay >= 3 && relay <= 10);
  const notePrefs =
    capabilities.supportsTracker && relays.length > 0
      ? { ...prefs, tracker: { enabled: tracker1 || tracker2, tracker1, tracker2 } }
      : prefs;
  return collectDraftDormancyNotes(
    boardFields,
    settings.current,
    {
      systemFamily: capabilities.systemFamily,
      capabilities,
      ...(notePrefs ? { prefs: notePrefs } : {}),
    },
    keys ? { keys } : undefined,
  );
}

/** The most relays the board stores in one APB relay list. */
export const MAX_APB_RELAYS = 10;

/** Ascending relay numbers (0-18) in an APB relay list; an unreadable stored value (`? (...)`) selects none. */
export function parseApbRelays(value: string): number[] {
  const relays = value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => /^\d{1,2}$/.test(part))
    .map(Number)
    .filter((relay) => relay <= 18);
  return [...new Set(relays)].sort((a, b) => a - b);
}

/**
 * Ascending openable relays plus relays 1 and 2, which stay listed on the Relays and Relay/Elevator pages while they
 * command a Tracker. Empty until the openable relays are loaded.
 */
export function withCommandRelays(openableRelays: readonly number[]): number[] {
  if (openableRelays.length === 0) return [];
  return [...new Set([...openableRelays, 1, 2])].sort((a, b) => a - b);
}

/** Relays 1 and 2 that command a Tracker: on a Tracker board they are missing from the openable relays. */
export function commandRelaysOf(
  openableRelays: readonly number[],
  capabilities: Pick<GateCapabilities, 'supportsTracker' | 'maxRelays'> | null,
): number[] {
  if (!capabilities?.supportsTracker) return [];
  return withCommandRelays(openableRelays).filter(
    (relay) => relay < capabilities.maxRelays && !openableRelays.includes(relay),
  );
}

/** True for a command relay's own settings, which a Tracker locks. Its elevators stay editable. */
export function isCommandRelayKey(key: string, commandRelays: readonly number[]): boolean {
  const relay = /^relay([12])(?!\d|Elevators$)/.exec(key)?.[1];
  return relay !== undefined && commandRelays.includes(Number(relay));
}

/**
 * A relay draft as it may be saved with the given openable relays: settings a Tracker locks and relays the page no
 * longer shows go back to `saved`. Returns `draft` itself when nothing has to change.
 */
export function reconcileRelayDraft(
  key: string,
  draft: string,
  saved: string,
  openableRelays: readonly number[],
  commandRelays: readonly number[],
): string {
  if (isCommandRelayKey(key, commandRelays)) return saved;
  if (key === 'relayPostalSwitch' || key === 'relayRotaryDial9') {
    return reconcileLockedBitfield(draft, saved, commandRelays);
  }
  return restoreHiddenRelays(key, draft, saved, openableRelays);
}

/**
 * Puts the saved selection back for relays the page no longer shows, so a draft made before Tracker was
 * turned off elsewhere can't write them. Returns `draft` itself when no hidden relay differs from `saved`.
 * - `holdOpenRelayN` / `relayNElevators`: the whole value belongs to one relay, so it is kept or restored
 *   (`relayNElevators` follows `withCommandRelays`).
 * - `sec*tz*Relays` and `apbRelaysIn` / `apbRelaysOut`: only the hidden relays are restored.
 * Returns `saved` when nothing the user picked is left to keep over an unreadable saved value, or when an APB
 * list would exceed `MAX_APB_RELAYS`, which the server refuses.
 */
export function restoreHiddenRelays(
  key: string,
  draft: string,
  saved: string,
  openableRelays: readonly number[],
): string {
  const single = SINGLE_RELAY_RE.exec(key);
  if (single) {
    const shown = single[2] ? withCommandRelays(openableRelays) : openableRelays;
    return shown.includes(Number(single[1] ?? single[2])) ? draft : saved;
  }
  if (draft.startsWith('? (')) return draft;
  if (SECURITY_RELAYS_RE.test(key)) {
    const readable = /^[01]+$/.test(saved);
    const restored = Array.from(draft, (bit, relay) =>
      openableRelays.includes(relay) ? bit : readable ? (saved[relay] ?? '0') : '0',
    ).join('');
    return !readable && restored !== draft && !restored.includes('1') ? saved : restored;
  }
  if (key === 'apbRelaysIn' || key === 'apbRelaysOut') {
    const isHidden = (relay: number) => !openableRelays.includes(relay);
    const picked = parseApbRelays(draft);
    const hiddenSaved = parseApbRelays(saved).filter(isHidden);
    if (picked.filter(isHidden).join() === hiddenSaved.join()) return draft;
    const restored = [...picked.filter((relay) => !isHidden(relay)), ...hiddenSaved];
    if (restored.length > MAX_APB_RELAYS) return saved;
    if (restored.length === 0 && saved.startsWith('? (')) return saved;
    return restored.sort((a, b) => a - b).join(',');
  }
  return draft;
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
  return parseApbRelays(value)
    .filter((relay) => !clearableRelays.has(relay))
    .join(',');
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
