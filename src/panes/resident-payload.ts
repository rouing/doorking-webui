import type { GateCapabilities } from '../types.ts';

/**
 * Strips Series-30/4E resident or vendor payload fields that the gate's capabilities do not support.
 * Fails closed when capabilities are absent.
 *
 * @param body - Request payload object.
 * @param capabilities - Gate capabilities (or null when unknown).
 * @returns Shallow copy without unsupported fields.
 */
export function stripUnsupportedResidentFields(
  body: Record<string, unknown>,
  capabilities?: GateCapabilities | null,
): Record<string, unknown> {
  const omit = new Set<string>();
  if (capabilities?.supportsCards !== true) omit.add('cards');
  if (capabilities?.supportsSecurityLevels !== true) omit.add('securityLevel');
  if (capabilities?.supportsElevators !== true) {
    omit.add('floor');
    omit.add('elevatorRef');
  }
  if (omit.size === 0) return { ...body };
  return Object.fromEntries(Object.entries(body).filter(([key]) => !omit.has(key)));
}

/** Converts resident floor form text to a JSON integer payload or `""` to clear. */
export function residentFloorPayload(raw: string): number | '' {
  const trimmed = raw.trim();
  return trimmed === '' ? '' : Number(trimmed);
}

/**
 * Computes the directory-visibility switch state and the minimal `hidden` patch
 * for a resident form. An existing entry already shown on the gate without a
 * phone can still be hidden (switch enabled) until its name is cleared, while
 * clearing an existing phone or name disables the switch as hidden to match
 * the server's shown-flag rule.
 */
export function residentHiddenState(input: {
  isExisting: boolean;
  initialHidden: boolean;
  initialHadPhone: boolean;
  hasName: boolean;
  hasPhone: boolean;
  hidden: boolean;
}): {
  canToggleHidden: boolean;
  checked: boolean;
  label: string;
  patch: { hidden: boolean } | Record<string, never>;
} {
  const canToggleHidden =
    input.hasName &&
    (input.hasPhone || (input.isExisting && !input.initialHidden && !input.initialHadPhone));
  const checked = canToggleHidden ? input.hidden : true;
  const sendHidden = !input.isExisting || (canToggleHidden && checked !== input.initialHidden);
  return {
    canToggleHidden,
    checked,
    label: canToggleHidden ? 'Hide from entry-panel directory' : 'Hidden (needs name & phone)',
    patch: sendHidden ? { hidden: checked } : {},
  };
}
