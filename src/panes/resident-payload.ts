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
