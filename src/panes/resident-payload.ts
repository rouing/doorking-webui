import type { GateCapabilities } from '../types.ts';

/**
 * Strips Series-30/4E resident or vendor payload fields that the gate's capabilities do not support.
 * Keeps every other field untouched for both create and edit requests.
 *
 * @param body - Request payload object.
 * @param capabilities - Gate capabilities (or partial/null when unknown).
 * @returns Shallow copy without unsupported fields.
 */
export function stripUnsupportedResidentFields(
  body: Record<string, unknown>,
  capabilities?: Partial<GateCapabilities> | null,
): Record<string, unknown> {
  const omit = new Set<string>();
  if (capabilities?.supportsCards === false) omit.add('cards');
  if (capabilities?.supportsSecurityLevels === false) omit.add('securityLevel');
  if (capabilities?.supportsElevators === false) {
    omit.add('floor');
    omit.add('elevatorRef');
  }
  if (omit.size === 0) return { ...body };
  return Object.fromEntries(Object.entries(body).filter(([key]) => !omit.has(key)));
}
