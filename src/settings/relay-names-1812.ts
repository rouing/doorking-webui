import type { SystemFamily } from '../types.ts';

export const SERIES1812_RELAY_NAME_MAX_LENGTH = 15;
export const SERIES30_RELAY_NAME_MAX_LENGTH = 24;
export const SERIES1812_MAX_RELAYS = 8;

export const SERIES1812_TCP_EMAIL_PAUSE_NOTE =
  'Direct TCP connections briefly pause board email notifications while connected. Status is refreshed manually only (no background polling).';
export const SERIES1812_SCHEDULE_TCP_NOTE =
  'Scheduled pulls on this 1812 Network (TCP) connection open one short connection ending with a disconnect (0x0C), which briefly pauses board transaction emails during the pull.';

// Maximum editable relay name length for the given system family.
export function relayNameMaxLength(systemFamily?: SystemFamily | null): number {
  return systemFamily === 'series1812'
    ? SERIES1812_RELAY_NAME_MAX_LENGTH
    : SERIES30_RELAY_NAME_MAX_LENGTH;
}

// Target board setting key for an 1812 relay name (relay0Name..relay7Name).
export function relayNameSettingKey(relay: number): string {
  return `relay${relay}Name`;
}

// Trim and clamp an 1812 relay name to the board's 15-character limit; returns '' when cleared.
export function normalize1812RelayName(raw: string | undefined | null): string {
  return (raw ?? '').trim().slice(0, SERIES1812_RELAY_NAME_MAX_LENGTH).trimEnd();
}

// Build a PUT /settings patch for a single 1812 relay rename, or {} when unchanged.
export function build1812RelayNamePatch(
  relay: number,
  currentValue: string | undefined | null,
  nextValue: string | undefined | null,
): Record<string, string> {
  if (!Number.isInteger(relay) || relay < 0 || relay >= SERIES1812_MAX_RELAYS) return {};
  const prev = normalize1812RelayName(currentValue);
  const next = normalize1812RelayName(nextValue);
  if (prev === next) return {};
  return { [relayNameSettingKey(relay)]: next };
}

// Extract relay 0..7 names from GET /settings fields so labels and revision come from the same read.
export function relayLabelsFromSettings(
  fields: readonly { key: string; value: string }[],
): Record<string, string> {
  const byKey = new Map(fields.map((field) => [field.key, field.value]));
  const labels: Record<string, string> = {};
  for (let relay = 0; relay < SERIES1812_MAX_RELAYS; relay += 1) {
    const val = byKey.get(relayNameSettingKey(relay));
    if (val !== undefined) labels[String(relay)] = val;
  }
  return labels;
}
