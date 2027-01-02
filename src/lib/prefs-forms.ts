/**
 * @module web/ui/lib/prefs-forms
 *
 * Pure edit-model mappers and patch builders shared by `ResidentPortalSettingsCard`,
 * `GateAlertsCard`, and `DeviceAssociation` so edited fields and rows are serialized,
 * validated, reconciled, and directly unit-testable.
 */
import type {
  AlertExtraRecipient,
  DeviceRange,
  GateAlertSettings,
  ResidentPortalPrefs,
} from '../types.ts';
import { requestBody, shownValues, type EditModelState } from './form-edits.ts';
import { DEFAULT_RESIDENT_PORTAL_PREFS } from './shared.ts';

/** Flat edit-model shape for all 11 Resident Self-Service Portal settings. */
export type PortalFormValues = {
  enabled: boolean;
  buzzEnabled: boolean;
  buzzRelays: string;
  pulseSeconds: string;
  requirePasskeyForBuzz: boolean;
  autoSendReroll: boolean;
  autoSendVisibility: boolean;
  showSnapshots: boolean;
  allowRequests: boolean;
  allowSocialLogin: boolean;
  maxRerollsPerDay: string;
} & Record<string, unknown>;

/**
 * Converts a saved `ResidentPortalPrefs` object into a flat `EditModelState` baseline.
 * When `buzzRelays` has never been saved, defaults to the first openable relay (if known)
 * so boards without relay 0 show and submit the same relay the server allows.
 */
export function portalModelValues(
  raw?: Partial<ResidentPortalPrefs> | null,
  openableRelays?: readonly number[],
): PortalFormValues {
  const src: ResidentPortalPrefs = { ...DEFAULT_RESIDENT_PORTAL_PREFS, ...(raw || {}) };
  const baseRelays = Array.isArray(raw?.buzzRelays)
    ? raw.buzzRelays
    : openableRelays !== undefined
      ? openableRelays.slice(0, 1)
      : DEFAULT_RESIDENT_PORTAL_PREFS.buzzRelays;
  const relays = [...new Set(baseRelays)].sort((a, b) => a - b);
  return {
    enabled: Boolean(src.enabled),
    buzzEnabled: Boolean(src.buzzEnabled),
    buzzRelays: relays.join(','),
    pulseSeconds: String(src.pulseSeconds),
    requirePasskeyForBuzz: Boolean(src.requirePasskeyForBuzz),
    autoSendReroll: Boolean(src.autoSendReroll),
    autoSendVisibility: Boolean(src.autoSendVisibility),
    showSnapshots: Boolean(src.showSnapshots),
    allowRequests: Boolean(src.allowRequests),
    allowSocialLogin: Boolean(src.allowSocialLogin),
    maxRerollsPerDay: String(src.maxRerollsPerDay),
  };
}

/** Parses a sorted CSV relay string back into numbers. */
export function parseBuzzRelays(csv: string): number[] {
  if (!csv.trim()) return [];
  return csv
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((num) => Number.isInteger(num) && num >= 0);
}

/** Gate capabilities affecting which Resident Portal controls are enabled or visible. */
export interface PortalLockCapabilities {
  serverInitiated?: boolean;
  supportsHiddenDirectory?: boolean;
}

/**
 * Keys hidden or disabled by the resulting portal values and current gate capabilities:
 * - `!enabled`: all 10 portal sub-fields.
 * - `!buzzEnabled`: `buzzRelays`, `pulseSeconds`, `requirePasskeyForBuzz`.
 * - `!serverInitiated`: `autoSendReroll`, `autoSendVisibility`.
 * - `!supportsHiddenDirectory`: `autoSendVisibility`.
 */
export function portalLockedKeys(
  values: Pick<PortalFormValues, 'enabled' | 'buzzEnabled'>,
  caps?: PortalLockCapabilities,
): (keyof PortalFormValues)[] {
  if (!values.enabled) {
    return [
      'buzzEnabled',
      'buzzRelays',
      'pulseSeconds',
      'requirePasskeyForBuzz',
      'autoSendReroll',
      'autoSendVisibility',
      'showSnapshots',
      'allowRequests',
      'allowSocialLogin',
      'maxRerollsPerDay',
    ];
  }
  const locked: (keyof PortalFormValues)[] = [];
  if (!values.buzzEnabled) {
    locked.push('buzzRelays', 'pulseSeconds', 'requirePasskeyForBuzz');
  }
  const serverInitiated = caps?.serverInitiated ?? true;
  const supportsHiddenDirectory = caps?.supportsHiddenDirectory ?? true;
  if (!serverInitiated) {
    locked.push('autoSendReroll', 'autoSendVisibility');
  } else if (!supportsHiddenDirectory) {
    locked.push('autoSendVisibility');
  }
  return locked;
}

/**
 * Builds the partial `residentPortal` PUT body containing every edited visible/enabled field in `model`.
 * Excludes `enabled` when `includeEnabled` is false (the immediate toggle sends `enabled` alone)
 * and always excludes keys hidden or disabled by `enabled`/`buzzEnabled` or gate capabilities.
 */
export function buildPortalSavePatch(
  model: EditModelState<PortalFormValues>,
  opts?: { includeEnabled?: boolean; caps?: PortalLockCapabilities; buzzRelaysStored?: boolean },
): Partial<ResidentPortalPrefs> {
  const raw = requestBody(model);
  const shown = shownValues(model);
  const locked = new Set<keyof PortalFormValues>(portalLockedKeys(shown, opts?.caps));
  const patch: Partial<ResidentPortalPrefs> = {};
  const includeEnabled = opts?.includeEnabled ?? false;
  if (includeEnabled && raw.enabled !== undefined) patch.enabled = raw.enabled;
  if (!locked.has('buzzEnabled') && raw.buzzEnabled !== undefined) {
    patch.buzzEnabled = raw.buzzEnabled;
  }
  if (!locked.has('buzzRelays')) {
    if (raw.buzzRelays !== undefined) {
      patch.buzzRelays = parseBuzzRelays(raw.buzzRelays);
    } else if (opts?.buzzRelaysStored === false) {
      // Unstored list with Buzz enabled: always submit the shown list (even untouched or empty).
      patch.buzzRelays = parseBuzzRelays(shown.buzzRelays);
    }
  }
  if (!locked.has('pulseSeconds') && raw.pulseSeconds !== undefined) {
    const parsed = Number(raw.pulseSeconds.trim());
    if (Number.isInteger(parsed)) patch.pulseSeconds = parsed;
  }
  if (!locked.has('requirePasskeyForBuzz') && raw.requirePasskeyForBuzz !== undefined) {
    patch.requirePasskeyForBuzz = raw.requirePasskeyForBuzz;
  }
  if (!locked.has('autoSendReroll') && raw.autoSendReroll !== undefined) {
    patch.autoSendReroll = raw.autoSendReroll;
  }
  if (!locked.has('autoSendVisibility') && raw.autoSendVisibility !== undefined) {
    patch.autoSendVisibility = raw.autoSendVisibility;
  }
  if (!locked.has('showSnapshots') && raw.showSnapshots !== undefined) {
    patch.showSnapshots = raw.showSnapshots;
  }
  if (!locked.has('allowRequests') && raw.allowRequests !== undefined) {
    patch.allowRequests = raw.allowRequests;
  }
  if (!locked.has('allowSocialLogin') && raw.allowSocialLogin !== undefined) {
    patch.allowSocialLogin = raw.allowSocialLogin;
  }
  if (!locked.has('maxRerollsPerDay') && raw.maxRerollsPerDay !== undefined) {
    const parsed = Number(raw.maxRerollsPerDay.trim());
    if (Number.isInteger(parsed)) patch.maxRerollsPerDay = parsed;
  }
  return patch;
}

/** Flat edit-model shape for `alerts.repeatedDenied` fields. */
export type AlertRuleFormValues = {
  enabled: boolean;
  threshold: string;
  windowMinutes: string;
} & Record<string, unknown>;

/** Converts saved `repeatedDenied` rules into an `EditModelState` baseline. */
export function alertRuleModelValues(
  repeatedDenied: GateAlertSettings['repeatedDenied'],
): AlertRuleFormValues {
  return {
    enabled: Boolean(repeatedDenied.enabled),
    threshold: String(repeatedDenied.threshold),
    windowMinutes: String(repeatedDenied.windowMinutes),
  };
}

/** Rule fields disabled when the repeated-denied alert rule is turned off. */
export function alertRuleLockedKeys(
  values: Pick<AlertRuleFormValues, 'enabled'>,
): (keyof AlertRuleFormValues)[] {
  return values.enabled ? [] : ['threshold', 'windowMinutes'];
}

/**
 * Builds a partial `alerts.repeatedDenied` PUT body containing only edited active rule fields.
 * Disabled threshold/window edits are never sent when the rule is off.
 */
export function buildAlertRulePatch(
  model: EditModelState<AlertRuleFormValues>,
): Partial<GateAlertSettings['repeatedDenied']> {
  const raw = requestBody(model);
  const locked = new Set<keyof AlertRuleFormValues>(alertRuleLockedKeys(shownValues(model)));
  const patch: Partial<GateAlertSettings['repeatedDenied']> = {};
  if (raw.enabled !== undefined) patch.enabled = raw.enabled;
  if (!locked.has('threshold') && raw.threshold !== undefined) {
    const parsed = Number(raw.threshold.trim());
    if (Number.isInteger(parsed)) patch.threshold = parsed;
  }
  if (!locked.has('windowMinutes') && raw.windowMinutes !== undefined) {
    const parsed = Number(raw.windowMinutes.trim());
    if (Number.isInteger(parsed)) patch.windowMinutes = parsed;
  }
  return patch;
}

/**
 * Replaces or adds an alert extra recipient identified by `originalEmail` (never array index).
 * Returns `null` when editing an existing recipient that was removed or changed by another admin.
 */
export function applyRecipientEdit(
  currentList: readonly AlertExtraRecipient[],
  originalEmail: string | null,
  originalSnapshotJson: string | null,
  nextEntry: AlertExtraRecipient,
): AlertExtraRecipient[] | null {
  if (originalEmail === null) {
    return [...currentList, nextEntry];
  }
  const idx = currentList.findIndex(
    (item) => item.email.trim().toLowerCase() === originalEmail.trim().toLowerCase(),
  );
  if (idx === -1) return null;
  const matched = currentList[idx];
  if (!matched) return null;
  if (originalSnapshotJson !== null && JSON.stringify(matched) !== originalSnapshotJson) {
    return null;
  }
  return currentList.map((item, i) => (i === idx ? nextEntry : item));
}

/**
 * Removes an alert extra recipient identified by email address (never array index).
 * Returns `null` when the recipient is no longer present in `currentList`.
 */
export function removeRecipientByEmail(
  currentList: readonly AlertExtraRecipient[],
  email: string,
): AlertExtraRecipient[] | null {
  const normalized = email.trim().toLowerCase();
  const idx = currentList.findIndex((item) => item.email.trim().toLowerCase() === normalized);
  if (idx === -1) return null;
  return currentList.filter((_, i) => i !== idx);
}

/** Outcome of reconciling an open Add/Edit recipient dialog after a foreign reload. */
export type RecipientDialogReloadAction =
  { action: 'advance'; revision: string | null } | { action: 'close'; message: string };

/**
 * After a foreign reload, advances the open recipient dialog's base revision when adding
 * a new recipient or when the edited recipient is unchanged; closes it with a plain-English
 * message if another administrator changed or removed that recipient.
 */
export function reconcileRecipientDialogAfterReload(
  currentList: readonly AlertExtraRecipient[],
  originalEmail: string | null,
  originalSnapshotJson: string | null,
  nextRevision: string | null,
): RecipientDialogReloadAction {
  if (originalEmail === null) {
    return { action: 'advance', revision: nextRevision };
  }
  const normalized = originalEmail.trim().toLowerCase();
  const current = currentList.find((item) => item.email.trim().toLowerCase() === normalized);
  if (
    !current ||
    (originalSnapshotJson !== null && JSON.stringify(current) !== originalSnapshotJson)
  ) {
    return {
      action: 'close',
      message:
        'This recipient was changed or removed by another administrator. Open it again to review the latest values.',
    };
  }
  return { action: 'advance', revision: nextRevision };
}

/**
 * Restores bit positions for newly locked Tracker command relays in shared bitstrings
 * (`relayPostalSwitch`, `relayRotaryDial9`) so edits to locked relays are never sent.
 */
export function reconcileLockedBitfield(
  edited: string,
  saved: string,
  lockedRelays: readonly number[],
): string {
  if (lockedRelays.length === 0) return edited;
  const len = Math.max(edited.length, saved.length);
  const chars = edited.padEnd(len, '0').split('');
  for (const relay of lockedRelays) {
    if (relay >= 0 && relay < len) {
      chars[relay] = saved[relay] ?? '0';
    }
  }
  return chars.slice(0, saved.length || len).join('');
}

/**
 * Sets one weekday (0 = Sunday) in a mask of seven '0'/'1' flags. A mask the board stored in a form
 * nobody can name (shown as "? (...)") starts over with no day set: the server accepts only seven flags.
 */
export function setWeekday(days: string, day: number, on: boolean): string {
  const flags = [...(isWeekdayMask(days) ? days : '0000000')];
  flags[day] = on ? '1' : '0';
  return flags.join('');
}

/** True when a day mask holds all seven flags, not blank or bytes nobody can name (shown as "? (...)"). */
export function isWeekdayMask(days: string): boolean {
  return /^[01]{7}$/.test(days);
}

/** True when a security relay mask holds all 19 flags, not bytes nobody can name (shown as "? (...)"). */
export function isSecurityRelayMask(mask: string): boolean {
  return /^[01]{19}$/.test(mask);
}

/**
 * Sets one relay (0-18) in a security relay mask. An unreadable stored mask starts over with no relay
 * set, as in `setWeekday`: the server accepts only 19 flags.
 */
export function setSecurityRelay(mask: string, relay: number, on: boolean): string {
  const flags = [...(isSecurityRelayMask(mask) ? mask : '0'.repeat(19))];
  flags[relay] = on ? '1' : '0';
  return flags.join('');
}

/** Row draft for Device Association with stable identity, saved original, and current content. */
export interface DeviceAssociationRow {
  id: number;
  original: DeviceRange | null;
  current: DeviceRange;
  /** True when a previously saved row is pending deletion (kept as a tombstone across reloads). */
  deleted?: boolean;
}

const sameDeviceRange = (a: DeviceRange, b: DeviceRange): boolean =>
  a.name === b.name && a.from === b.from && a.to === b.to;

const rangeLabel = (range: DeviceRange): string => range.name.trim() || `${range.from}-${range.to}`;

/** Builds initial row drafts from a saved Device Association list. */
export function createDeviceAssociationRows(
  saved: readonly DeviceRange[],
  nextId: () => number,
): DeviceAssociationRow[] {
  return saved.map((item) => ({
    id: nextId(),
    original: { name: item.name, from: item.from, to: item.to },
    current: { name: item.name, from: item.from, to: item.to },
  }));
}

/**
 * Reconciles row drafts against a reloaded saved list:
 * - Unedited rows adopt the new saved values.
 * - Edited rows whose original entry is unchanged on the server survive untouched.
 * - Edited rows whose original entry was changed or removed by another admin are dropped
 *   and reported in `droppedByReload`.
 * - Newly added rows (`original === null`) always survive.
 */
export function reconcileDeviceAssociationRows(
  rows: readonly DeviceAssociationRow[],
  nextSaved: readonly DeviceRange[],
  nextId: () => number,
): { rows: DeviceAssociationRow[]; droppedByReload: string[] } {
  const unmatched = nextSaved.map((item) => ({ name: item.name, from: item.from, to: item.to }));
  const takeMatching = (original: DeviceRange): DeviceRange | null => {
    const idx = unmatched.findIndex((candidate) => sameDeviceRange(candidate, original));
    if (idx === -1) return null;
    const [matched] = unmatched.splice(idx, 1);
    return matched ?? null;
  };

  const kept: DeviceAssociationRow[] = [];
  const droppedByReload: string[] = [];
  for (const row of rows) {
    if (row.original === null) {
      kept.push(row);
      continue;
    }
    const stillThere = takeMatching(row.original);
    if (row.deleted) {
      // Keep the tombstone while the row still exists on the server so reloads don't re-add it.
      if (stillThere) {
        kept.push({ id: row.id, original: stillThere, current: row.current, deleted: true });
      } else {
        droppedByReload.push(rangeLabel(row.original));
      }
      continue;
    }
    const edited = !sameDeviceRange(row.current, row.original);
    if (stillThere) {
      kept.push({
        id: row.id,
        original: stillThere,
        current: edited ? row.current : stillThere,
      });
      continue;
    }
    if (edited) {
      droppedByReload.push(rangeLabel(row.original));
    }
  }
  for (const added of unmatched) {
    kept.push({
      id: nextId(),
      original: added,
      current: { ...added },
    });
  }
  return { rows: kept, droppedByReload };
}

/** Serializes trimmed active (non-deleted) row drafts into the `PUT /prefs` payload. */
export function buildDeviceAssociationPayload(
  rows: readonly DeviceAssociationRow[],
): DeviceRange[] {
  return rows
    .filter((row) => !row.deleted)
    .map((row) => ({
      name: row.current.name.trim(),
      from: row.current.from.trim(),
      to: row.current.to.trim(),
    }));
}
