/**
 * @module web/ui/settings/relayRanges
 *
 * Client-side validation for Series-30 / 4E Relay 0–2 entry code ranges, matching
 * `checkEntryCodeRanges` in `api/src/gate-settings.ts`.
 */

const FOUR_DIGIT_CODE_RE = /^\d{4}$/;

/** Setting keys for one relay's entry code range endpoints. */
export function relayEntryCodeRangeKeys(relay: number): { fromKey: string; toKey: string } {
  return {
    fromKey: `relay${relay}EntryCodeRangeFrom`,
    toKey: `relay${relay}EntryCodeRangeTo`,
  };
}

/**
 * Validates Relay 0–2 entry code ranges for any relay touched by pending edits.
 *
 * Mirrors `api/src/gate-settings.ts#checkEntryCodeRanges`:
 * - Relays excluded from `visibleRelays` (when provided) do not emit validation errors, but valid hidden
 *   ranges still participate as overlap peers.
 * - Untouched relays are not validated, so pre-existing malformed peer ranges never block unrelated edits.
 * - A touched relay must have both `From` and `To` blank, or both 4-digit codes with `From <= To` and no
 *   inclusive overlap with any other relay whose merged effective range is valid.
 *
 * @param effectiveValues - Merged setting values (unsaved edits over working-copy values).
 * @param touchedRelays - Relay indices (0–2) whose `From` or `To` key was edited.
 * @param visibleRelays - Optional set of relay indices currently visible after `requires` filtering.
 * @returns Map of setting key (`relayNEntryCodeRangeFrom`/`To`) to error message.
 */
export function validateRelayEntryCodeRanges(
  effectiveValues: Record<string, string>,
  touchedRelays: Iterable<number>,
  visibleRelays?: ReadonlySet<number>,
): Record<string, string> {
  const touched = new Set(touchedRelays);
  const ranges = [0, 1, 2].map((relay) => {
    const { fromKey, toKey } = relayEntryCodeRangeKeys(relay);
    const from = (effectiveValues[fromKey] ?? '').trim();
    const to = (effectiveValues[toKey] ?? '').trim();
    const valid = FOUR_DIGIT_CODE_RE.test(from) && FOUR_DIGIT_CODE_RE.test(to) && Number(from) <= Number(to);
    return { relay, fromKey, toKey, from, to, valid };
  });

  const errors: Record<string, string> = {};
  for (const range of ranges) {
    if (visibleRelays && !visibleRelays.has(range.relay)) continue;
    if (!touched.has(range.relay)) continue;
    const { relay, fromKey, toKey, from, to } = range;
    if (from === '' && to === '') continue;

    const name = `Relay ${relay} entry code range`;
    if (!FOUR_DIGIT_CODE_RE.test(from) || !FOUR_DIGIT_CODE_RE.test(to)) {
      const message = `${name}: set both from and to, or clear both`;
      errors[fromKey] = message;
      errors[toKey] = message;
      continue;
    }
    if (Number(from) > Number(to)) {
      const message = `${name}: from (${from}) is after to (${to})`;
      errors[fromKey] = message;
      errors[toKey] = message;
      continue;
    }
    const peer = ranges.find((other) => other !== range
      && other.valid
      && Number(from) <= Number(other.to)
      && Number(other.from) <= Number(to));
    if (peer) {
      const message = `${name} ${from}-${to} overlaps relay ${peer.relay}'s range ${peer.from}-${peer.to}`;
      errors[fromKey] = message;
      errors[toKey] = message;
    }
  }
  return errors;
}

export interface RelayRangeSettings {
  fields: readonly { key: string }[];
  edits: Readonly<Record<string, string>>;
  field: (key: string) => { value: string } | undefined;
}

/**
 * Computes Relay 0–2 entry code range errors using all relays as overlap peers while emitting errors only
 * for relays visible in `settings.fields`.
 */
export function relayRangeErrorsFor(settings: RelayRangeSettings): Record<string, string> {
  const visibleKeys = new Set(settings.fields.map((setting) => setting.key));
  const visibleRelays = new Set<number>();
  const touchedRelays = new Set<number>();
  const effectiveValues: Record<string, string> = {};
  for (const relay of [0, 1, 2]) {
    const { fromKey, toKey } = relayEntryCodeRangeKeys(relay);
    if (visibleKeys.has(fromKey) || visibleKeys.has(toKey)) visibleRelays.add(relay);
    if (fromKey in settings.edits || toKey in settings.edits) touchedRelays.add(relay);
    const fromField = settings.field(fromKey);
    const toField = settings.field(toKey);
    if (fromField) effectiveValues[fromKey] = fromKey in settings.edits ? settings.edits[fromKey] : fromField.value;
    if (toField) effectiveValues[toKey] = toKey in settings.edits ? settings.edits[toKey] : toField.value;
  }
  return validateRelayEntryCodeRanges(effectiveValues, touchedRelays, visibleRelays);
}
