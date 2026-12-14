/**
 * @module web/ui/settings/bridge-admin-helpers
 *
 * Pure state-evaluation, RC-9 AT command validation, radio-diff, config-validation, and capability-gating helpers
 * for the Serial Bridge remote administration panel (`BridgeAdmin.tsx`).
 */
import { formatBoardVariant, formatKeySource } from '../lib/shared.ts';
import type {
  BridgeAdminConfig,
  BridgeAdminConfigUpdate,
  BridgeAdminStatus,
  BridgeDeviceInfo,
  BridgeRadioInfo,
  BridgeRadioSettings,
} from '../types.ts';

/** Standard AC-30 / UI disabled-state messages. */
export const BRIDGE_ADMIN_MESSAGES = {
  offline: 'The bridge is offline.',
  revoked: 'This bridge is revoked.',
  adminUnsupported: "This bridge's firmware does not support remote administration. Update the bridge's firmware.",
  adminInFlight: 'Another change to this bridge is in progress. Try again when it finishes.',
  jobRunning: "The gate's bridge is in use by a pull, send, relay call or update. Try again when it ends.",
  stickUpdating: 'A radio stick firmware update is in progress.',
  radioUnverified: "AT control is disabled until the radio's replies are verified on the bench.",
  radioQueryUnsupported: "Reading the radio's settings is not available yet. The settings shown are the last ones this server set.",
  farUnitAckRequired: 'Confirm that the radio at the gate will be changed to match; this bridge cannot change it.',
  wifiReadOnlyHint: 'Wi-Fi can be changed only at the bridge (Bluetooth, USB-C console/Web Serial, or encrypted local setup).',
} as const;

export interface BridgeAdminStateInput {
  bridge: Pick<BridgeDeviceInfo, 'online' | 'state' | 'revokedAt' | 'features' | 'adminInFlight' | 'stickUpdate' | 'radio'>;
  radioInfo?: Pick<BridgeRadioInfo, 'readSupported' | 'radioAtSupported'> | null;
  jobRunning?: boolean;
}

export interface BridgeAdminState {
  offline: boolean;
  revoked: boolean;
  adminSupported: boolean;
  hasWifi: boolean;
  radioAtSupported: boolean;
  readSupported: boolean;
  adminInFlight: boolean;
  jobRunning: boolean;
  stickUpdating: boolean;
  readsDisabled: boolean;
  readsDisabledReason: string | null;
  writesDisabled: boolean;
  writesDisabledReason: string | null;
  radioDisabled: boolean;
  radioDisabledReason: string | null;
  readRadioDisabled: boolean;
  readRadioDisabledReason: string | null;
  recoverDisabled: boolean;
  recoverDisabledReason: string | null;
  restartDisabled: boolean;
  restartDisabledReason: string | null;
}

const TERMINAL_STICK_STATES = new Set(['idle', 'done', 'ok', 'failed', 'error', 'aborted', 'cancelled']);

/**
 * Evaluates all capability and operational disabled states for the Bridge Admin panel.
 */
export function evaluateBridgeAdminState({ bridge, radioInfo, jobRunning }: BridgeAdminStateInput): BridgeAdminState {
  const offline = !bridge.online;
  const revoked = bridge.state === 'revoked' || bridge.revokedAt !== null;
  const features = bridge.features ?? [];
  const adminSupported = features.includes('admin');
  const hasWifi = features.includes('wifi');
  const radioAtSupported = radioInfo ? radioInfo.radioAtSupported : features.includes('radio_at');
  const readSupported = Boolean(radioAtSupported && radioInfo?.readSupported);
  const adminInFlight = Boolean(bridge.adminInFlight);
  const jobActive = Boolean(jobRunning);
  const stickUpdating = Boolean(bridge.stickUpdate && !TERMINAL_STICK_STATES.has(bridge.stickUpdate.state));

  const readsDisabledReason = offline
    ? BRIDGE_ADMIN_MESSAGES.offline
    : !adminSupported
      ? BRIDGE_ADMIN_MESSAGES.adminUnsupported
      : null;
  const readsDisabled = readsDisabledReason !== null;

  const writesDisabledReason = offline
    ? BRIDGE_ADMIN_MESSAGES.offline
    : revoked
      ? BRIDGE_ADMIN_MESSAGES.revoked
      : !adminSupported
        ? BRIDGE_ADMIN_MESSAGES.adminUnsupported
        : adminInFlight
          ? BRIDGE_ADMIN_MESSAGES.adminInFlight
          : jobActive
            ? BRIDGE_ADMIN_MESSAGES.jobRunning
            : stickUpdating
              ? BRIDGE_ADMIN_MESSAGES.stickUpdating
              : null;
  const writesDisabled = writesDisabledReason !== null;

  const radioDisabledReason = writesDisabledReason
    ?? (!radioAtSupported ? BRIDGE_ADMIN_MESSAGES.radioUnverified : null);
  const radioDisabled = radioDisabledReason !== null;

  const readRadioDisabledReason = readsDisabledReason
    ?? (!radioAtSupported
      ? BRIDGE_ADMIN_MESSAGES.radioUnverified
      : !readSupported
        ? BRIDGE_ADMIN_MESSAGES.radioQueryUnsupported
        : null);
  const readRadioDisabled = readRadioDisabledReason !== null;

  return {
    offline,
    revoked,
    adminSupported,
    hasWifi,
    radioAtSupported,
    readSupported,
    adminInFlight,
    jobRunning: jobActive,
    stickUpdating,
    readsDisabled,
    readsDisabledReason,
    writesDisabled,
    writesDisabledReason,
    radioDisabled,
    radioDisabledReason,
    readRadioDisabled,
    readRadioDisabledReason,
    recoverDisabled: radioDisabled,
    recoverDisabledReason: radioDisabledReason,
    restartDisabled: writesDisabled,
    restartDisabledReason: writesDisabledReason,
  };
}

export interface BridgeStatusDisplayModel {
  boardVariantLabel: string;
  keySourceLabel: string;
  keySourceColor: 'primary' | 'default';
  showWifi: boolean;
  wifiSsid: string | null;
  wifiRssi: number | null;
  flashEncryptionLabel: string;
  nvsEncryptionLabel: string;
}

/**
 * Derives capability-gated display labels and Wi-Fi visibility from `BridgeAdminStatus` (`RC-6`, `RC-26`).
 */
export function getBridgeStatusDisplayModel(status: BridgeAdminStatus): BridgeStatusDisplayModel {
  const showWifi = status.features.includes('wifi');
  return {
    boardVariantLabel: formatBoardVariant(status.boardVariant),
    keySourceLabel: formatKeySource(status.keySource),
    keySourceColor: status.keySource === 'ecdsa_efuse' ? 'primary' : 'default',
    showWifi,
    wifiSsid: showWifi ? status.network.wifiSsid : null,
    wifiRssi: showWifi ? status.network.wifiRssi : null,
    flashEncryptionLabel: status.flashEncryptionEnabled ? 'Flash encrypted' : 'Flash unencrypted',
    nvsEncryptionLabel: status.nvsEncrypted ? 'NVS encrypted' : 'NVS unencrypted',
  };
}

/** Ordered radio field metadata matching `RC-9` and `AC-25`. */
export const RADIO_FIELD_SPECS: ReadonlyArray<{
  key: keyof BridgeRadioSettings;
  atName: string;
  label: string;
  min: number;
  max: number;
}> = [
  { key: 'sf', atName: 'SF', label: 'Spreading factor (SF)', min: 7, max: 12 },
  { key: 'bw', atName: 'BW', label: 'Bandwidth (BW)', min: 0, max: 2 },
  { key: 'cr', atName: 'CR', label: 'Coding rate (CR)', min: 1, max: 4 },
  { key: 'pwr', atName: 'PWR', label: 'Power (PWR)', min: 10, max: 22 },
  { key: 'netId', atName: 'NETID', label: 'Network ID (NETID)', min: 0, max: 65535 },
  { key: 'txCh', atName: 'TXCH', label: 'TX channel (TXCH)', min: 0, max: 80 },
  { key: 'rxCh', atName: 'RXCH', label: 'RX channel (RXCH)', min: 0, max: 80 },
  { key: 'addr', atName: 'ADDR', label: 'Address (ADDR)', min: 0, max: 65535 },
  { key: 'lbt', atName: 'LBT', label: 'Listen before talk (LBT)', min: 0, max: 1 },
  { key: 'key', atName: 'KEY', label: 'Key (KEY)', min: 0, max: 65535 },
];

export const MAX_RADIO_CHANGES = 8;

/**
 * Builds a diff containing only changed radio settings in fixed `RC-9` order.
 */
export function buildRadioSettingsDiff(
  current: BridgeRadioSettings | null | undefined,
  draft: BridgeRadioSettings,
): { diff: BridgeRadioSettings; count: number; tooMany: boolean } {
  const diff: BridgeRadioSettings = {};
  let count = 0;
  for (const { key } of RADIO_FIELD_SPECS) {
    const nextVal = draft[key];
    if (nextVal === undefined) continue;
    if (current && current[key] === nextVal) continue;
    diff[key] = nextVal;
    count++;
  }
  return { diff, count, tooMany: count > MAX_RADIO_CHANGES };
}

/**
 * Validates radio settings against `RC-9` integer bounds.
 */
export function validateRadioSettings(
  settings: BridgeRadioSettings,
): Partial<Record<keyof BridgeRadioSettings, string>> {
  const errors: Partial<Record<keyof BridgeRadioSettings, string>> = {};
  for (const { key, label, min, max } of RADIO_FIELD_SPECS) {
    const val = settings[key];
    if (val === undefined) continue;
    if (!Number.isInteger(val) || val < min || val > max) {
      errors[key] = `${label} must be from ${min} to ${max}.`;
    }
  }
  return errors;
}

const RC9_SET_RANGES: Record<string, { min: number; max: number }> = {
  SF: { min: 7, max: 12 },
  BW: { min: 0, max: 2 },
  CR: { min: 1, max: 4 },
  PWR: { min: 10, max: 22 },
  NETID: { min: 0, max: 65535 },
  LBT: { min: 0, max: 1 },
  MODE: { min: 1, max: 1 },
  TXCH: { min: 0, max: 80 },
  RXCH: { min: 0, max: 80 },
  RSSI: { min: 0, max: 0 },
  ADDR: { min: 0, max: 65535 },
  KEY: { min: 0, max: 65535 },
};

const RC9_QUERY_NAMES = new Set([
  'SF', 'BW', 'CR', 'PWR', 'NETID', 'LBT', 'MODE', 'TXCH', 'RXCH', 'RSSI', 'ADDR', 'KEY', 'COMM', 'VER', 'HELP', 'BAUD',
]);

const RC9_BARE_NAMES = new Set(['VER', 'HELP']);

export type Rc9CommandValidation =
  | { ok: true; normalized: string }
  | { ok: false; normalized: string; reason: string };

/**
 * Client-side `RC-9` AT command grammar validator (mirrors server and firmware allow-list).
 */
export function validateRc9AtCommand(raw: string): Rc9CommandValidation {
  const trimmed = raw.trim();
  const normalized = trimmed.toUpperCase();
  if (!normalized) {
    return { ok: false, normalized, reason: 'Command cannot be empty.' };
  }
  if (/[\r\n]/.test(trimmed)) {
    return { ok: false, normalized, reason: 'Commands must not contain CR or LF.' };
  }
  if (normalized.length > 48) {
    return { ok: false, normalized, reason: 'Command must be at most 48 characters.' };
  }
  if (!/^[A-Z0-9+=?",]+$/.test(normalized)) {
    return { ok: false, normalized, reason: 'Only A-Z, 0-9, +, =, ?, ", and , are allowed.' };
  }

  if (normalized === '+++' || normalized.includes('+++')) {
    return { ok: false, normalized, reason: '+++ is reserved for firmware-managed AT entry.' };
  }
  if (normalized === 'EXIT' || normalized === 'AT+EXIT') {
    return { ok: false, normalized, reason: 'AT+EXIT is managed automatically by the bridge.' };
  }
  if (normalized === 'ATE' || normalized === 'AT+ATE' || /^ATE[01]?$/.test(normalized)) {
    return { ok: false, normalized, reason: 'ATE toggles echo and is managed by the bridge profile.' };
  }
  if (normalized === 'ALLP' || normalized === 'AT+ALLP' || normalized.startsWith('AT+ALLP=')) {
    return { ok: false, normalized, reason: 'AT+ALLP changes baud rate and mode at once, which can lose the stick.' };
  }
  if (normalized === 'RESTORE' || normalized === 'AT+RESTORE') {
    return { ok: false, normalized, reason: 'AT+RESTORE resets the stick to 115200 baud, which loses the bridge link.' };
  }
  if (normalized === 'AT+BAUD' || normalized.startsWith('AT+BAUD=')) {
    return { ok: false, normalized, reason: 'AT+BAUD cannot be changed; the bridge requires 19200 baud.' };
  }

  if (!normalized.startsWith('AT+')) {
    return { ok: false, normalized, reason: 'Command must use the AT+<NAME> form.' };
  }

  const rest = normalized.slice(3);
  if (rest.endsWith('?')) {
    const name = rest.slice(0, -1);
    if (!RC9_QUERY_NAMES.has(name)) {
      return { ok: false, normalized, reason: `AT+${name}? is not an allowed query command.` };
    }
    return { ok: true, normalized };
  }

  const eqIdx = rest.indexOf('=');
  if (eqIdx === -1) {
    if (!RC9_BARE_NAMES.has(rest)) {
      return { ok: false, normalized, reason: `AT+${rest} is not an allowed bare command.` };
    }
    return { ok: true, normalized };
  }

  const name = rest.slice(0, eqIdx);
  const val = rest.slice(eqIdx + 1);
  if (name === 'COMM') {
    if (val !== '"8N1"' && val !== '8N1') {
      return { ok: false, normalized, reason: 'AT+COMM only allows "8N1".' };
    }
    return { ok: true, normalized };
  }

  const range = RC9_SET_RANGES[name];
  if (!range) {
    return { ok: false, normalized, reason: `AT+${name}= is not in the RC-9 allow-list.` };
  }
  if (!/^\d+$/.test(val)) {
    return { ok: false, normalized, reason: `AT+${name}= requires an integer from ${range.min} to ${range.max}.` };
  }
  const num = Number(val);
  if (!Number.isSafeInteger(num) || num < range.min || num > range.max) {
    return { ok: false, normalized, reason: `${name} must be from ${range.min} to ${range.max}.` };
  }
  return { ok: true, normalized };
}

export interface Rc9BatchValidation {
  valid: boolean;
  commands: string[];
  errors: Array<{ index: number; command: string; reason: string }>;
  listError: string | null;
}

/**
 * Validates a batch of 1..8 AT command lines against `RC-9` and `AC-26`.
 */
export function validateRc9AtCommands(rawLines: string[]): Rc9BatchValidation {
  const nonEmpty = rawLines.map((l) => l.trim()).filter(Boolean);
  if (nonEmpty.length === 0) {
    return { valid: false, commands: [], errors: [], listError: 'Send 1 to 8 commands of at most 48 characters each.' };
  }
  const listError = nonEmpty.length > 8 ? 'Send 1 to 8 commands of at most 48 characters each.' : null;
  const commands: string[] = [];
  const errors: Array<{ index: number; command: string; reason: string }> = [];
  nonEmpty.forEach((line, index) => {
    const res = validateRc9AtCommand(line);
    commands.push(res.normalized);
    if (!res.ok) {
      errors.push({ index, command: line, reason: res.reason });
    }
  });
  return {
    valid: listError === null && errors.length === 0,
    commands,
    errors,
    listError,
  };
}

/**
 * Evaluates whether Radio Settings or Advanced AT can be submitted, enforcing the far-unit acknowledgement checkbox.
 */
export function canSubmitRadioAction(opts: {
  disabled: boolean;
  acknowledgeFarUnit: boolean;
  hasPayload: boolean;
  hasErrors: boolean;
}): { allowed: boolean; reason: string | null } {
  if (opts.disabled) return { allowed: false, reason: 'Radio controls are currently disabled.' };
  if (!opts.hasPayload) return { allowed: false, reason: 'Change at least one setting or enter a command.' };
  if (opts.hasErrors) return { allowed: false, reason: 'Fix validation errors before sending.' };
  if (!opts.acknowledgeFarUnit) return { allowed: false, reason: BRIDGE_ADMIN_MESSAGES.farUnitAckRequired };
  return { allowed: true, reason: null };
}

function isValidIpv4(value: string): boolean {
  const parts = value.trim().split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
}

function isValidWssUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'wss:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Validates Network & Server configuration draft fields (`PC-7`, `UD-F5`, `AC-21`).
 */
export function validateBridgeConfigDraft(draft: BridgeAdminConfig): Record<string, string> {
  const errors: Record<string, string> = {};
  const hostname = draft.hostname.trim();
  if (!/^[a-z0-9-]{1,32}$/.test(hostname)) {
    errors.hostname = 'Use 1 to 32 characters: lowercase letters, digits and hyphens.';
  }
  if (!isValidWssUrl(draft.serverUrl)) {
    errors.serverUrl = 'Enter a valid wss:// server address.';
  }
  if (draft.ethUseStatic) {
    if (!draft.ethIp.trim() || !draft.ethNetmask.trim()) {
      if (!draft.ethIp.trim()) errors.ethIp = 'A static address needs an IP address and a netmask.';
      if (!draft.ethNetmask.trim()) errors.ethNetmask = 'A static address needs an IP address and a netmask.';
    }
    if (draft.ethIp.trim() && !isValidIpv4(draft.ethIp)) {
      errors.ethIp = 'Enter an IPv4 address such as 192.0.2.10.';
    }
    if (draft.ethNetmask.trim() && !isValidIpv4(draft.ethNetmask)) {
      errors.ethNetmask = 'Enter an IPv4 address such as 192.0.2.10.';
    }
    if (draft.ethGateway.trim() && !isValidIpv4(draft.ethGateway)) {
      errors.ethGateway = 'Enter an IPv4 address such as 192.0.2.10.';
    }
    if (draft.ethDns.trim() && !isValidIpv4(draft.ethDns)) {
      errors.ethDns = 'Enter an IPv4 address such as 192.0.2.10.';
    }
  }
  return errors;
}

/**
 * Computes changed-only fields for `PUT /api/gates/:phone/bridges/:id/config`.
 */
export function buildBridgeConfigDiff(
  current: BridgeAdminConfig,
  draft: BridgeAdminConfig,
): BridgeAdminConfigUpdate {
  const diff: BridgeAdminConfigUpdate = {};
  const nextHost = draft.hostname.trim();
  if (nextHost !== current.hostname) diff.hostname = nextHost;
  if (draft.ethUseStatic !== current.ethUseStatic) diff.ethUseStatic = draft.ethUseStatic;
  if (draft.ethUseStatic) {
    if (draft.ethIp.trim() !== current.ethIp) diff.ethIp = draft.ethIp.trim();
    if (draft.ethNetmask.trim() !== current.ethNetmask) diff.ethNetmask = draft.ethNetmask.trim();
    if (draft.ethGateway.trim() !== current.ethGateway) diff.ethGateway = draft.ethGateway.trim();
    if (draft.ethDns.trim() !== current.ethDns) diff.ethDns = draft.ethDns.trim();
  }
  const nextServerUrl = draft.serverUrl.trim();
  if (nextServerUrl !== current.serverUrl) diff.serverUrl = nextServerUrl;
  return diff;
}
