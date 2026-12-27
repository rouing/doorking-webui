/**
 * @module web/ui/settings/bridge-admin-helpers
 *
 * Pure state-evaluation, RC-9 AT command validation, radio-diff, config-validation, and capability-gating helpers
 * for the Serial Bridge remote administration panel (`BridgeAdmin.tsx`).
 */
import { isValidBridgeHost, parseBridgeAuthority } from '@rouing/doorking-protocol/bridge-host';
import { ApiError } from '../api.ts';
import { isValidIpv4 } from '../bridge/provisioning.ts';
import { formatBoardVariant, formatKeySource } from '../lib/shared.ts';
import type {
  BridgeAdminConfig,
  BridgeAdminConfigUpdate,
  BridgeAdminStatus,
  BridgeDeviceInfo,
  BridgeE220Config,
  BridgeE220WriteRequest,
  BridgeRadioInfo,
  BridgeRadioSettings,
} from '../types.ts';

/** Standard AC-30 / UI disabled-state messages. */
export const BRIDGE_ADMIN_MESSAGES = {
  offline: 'The bridge is offline.',
  revoked: 'This bridge is revoked.',
  adminUnsupported:
    "This bridge's firmware does not support remote administration. Update the bridge's firmware.",
  adminInFlight: 'Another change to this bridge is in progress. Try again when it finishes.',
  jobRunning:
    "The gate's bridge is in use by a pull, send, relay call or update. Try again when it ends.",
  stickUpdating: 'A radio stick firmware update is in progress.',
  radioUnverified: "AT control is disabled until the radio's replies are verified on the bench.",
  radioQueryUnsupported:
    "Reading the radio's settings is not available yet. The settings shown are the last ones this server set.",
  farUnitAckRequired:
    'Confirm that the radio at the gate will be changed to match; this bridge cannot change it.',
  wifiReadOnlyHint:
    'Wi-Fi can be changed only at the bridge (Bluetooth, USB-C console/Web Serial, or encrypted local setup).',
} as const;

export interface BridgeAdminStateInput {
  bridge: Pick<
    BridgeDeviceInfo,
    'online' | 'state' | 'revokedAt' | 'features' | 'adminInFlight' | 'stickUpdate' | 'radio'
  >;
  radioInfo?: Pick<BridgeRadioInfo, 'readSupported'> | null;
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

const TERMINAL_STICK_STATES = new Set([
  'idle',
  'done',
  'ok',
  'failed',
  'error',
  'aborted',
  'cancelled',
]);

/**
 * Evaluates all capability and operational disabled states for the Bridge Admin panel.
 */
export function evaluateBridgeAdminState({
  bridge,
  radioInfo,
  jobRunning,
}: BridgeAdminStateInput): BridgeAdminState {
  const offline = !bridge.online;
  const revoked = bridge.state === 'revoked' || bridge.revokedAt !== null;
  const features = bridge.features ?? [];
  const adminSupported = features.includes('admin');
  const hasWifi = features.includes('wifi');
  const radioAtSupported = features.includes('radio_at');
  const readSupported = Boolean(radioAtSupported && radioInfo?.readSupported);
  const adminInFlight = Boolean(bridge.adminInFlight);
  const jobActive = Boolean(jobRunning);
  const stickUpdating = Boolean(
    bridge.stickUpdate && !TERMINAL_STICK_STATES.has(bridge.stickUpdate.state),
  );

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

  const radioDisabledReason =
    writesDisabledReason ?? (!radioAtSupported ? BRIDGE_ADMIN_MESSAGES.radioUnverified : null);
  const radioDisabled = radioDisabledReason !== null;

  const readRadioDisabledReason =
    readsDisabledReason ??
    (!radioAtSupported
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
    wifiSsid: showWifi ? (status.network.wifiSsid ?? null) : null,
    wifiRssi: showWifi ? (status.network.wifiRssi ?? null) : null,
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
  { key: 'netId', atName: 'NETID', label: 'Network ID (NETID)', min: 0, max: 255 },
  { key: 'txCh', atName: 'TXCH', label: 'TX channel (TXCH)', min: 0, max: 81 },
  { key: 'rxCh', atName: 'RXCH', label: 'RX channel (RXCH)', min: 0, max: 81 },
  { key: 'addr', atName: 'ADDR', label: 'Address (ADDR)', min: 0, max: 65535 },
  { key: 'lbt', atName: 'LBT', label: 'Listen before talk (LBT)', min: 0, max: 1 },
  { key: 'key', atName: 'KEY', label: 'Key (KEY)', min: 0, max: 0 },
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
      errors[key] =
        min === max ? `${label} must be ${min}.` : `${label} must be from ${min} to ${max}.`;
    }
  }
  return errors;
}

const RC9_SET_RANGES: Record<string, { min: number; max: number }> = {
  SF: { min: 7, max: 12 },
  BW: { min: 0, max: 2 },
  CR: { min: 1, max: 4 },
  PWR: { min: 10, max: 22 },
  NETID: { min: 0, max: 255 },
  LBT: { min: 0, max: 1 },
  MODE: { min: 1, max: 1 },
  TXCH: { min: 0, max: 81 },
  RXCH: { min: 0, max: 81 },
  RSSI: { min: 0, max: 0 },
  ADDR: { min: 0, max: 65535 },
  KEY: { min: 0, max: 0 },
};

const RC9_QUERY_NAMES = new Set([
  'SF',
  'BW',
  'CR',
  'PWR',
  'NETID',
  'LBT',
  'MODE',
  'TXCH',
  'RXCH',
  'RSSI',
  'ADDR',
  'KEY',
  'COMM',
  'BAUD',
]);

const RC9_BARE_NAMES = new Set(['VER', 'HELP']);

export type Rc9CommandValidation =
  { ok: true; normalized: string } | { ok: false; normalized: string; reason: string };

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
    return {
      ok: false,
      normalized,
      reason: 'ATE toggles echo and is managed by the bridge profile.',
    };
  }
  if (normalized === 'ALLP' || normalized === 'AT+ALLP' || normalized.startsWith('AT+ALLP=')) {
    return {
      ok: false,
      normalized,
      reason: 'AT+ALLP changes baud rate and mode at once, which can lose the stick.',
    };
  }
  if (normalized === 'RESTORE' || normalized === 'AT+RESTORE') {
    return {
      ok: false,
      normalized,
      reason: 'AT+RESTORE resets the stick to 115200 baud, which loses the bridge link.',
    };
  }
  if (normalized === 'AT+BAUD' || normalized.startsWith('AT+BAUD=')) {
    return {
      ok: false,
      normalized,
      reason: 'AT+BAUD cannot be changed; the bridge requires 19200 baud.',
    };
  }
  if (normalized === 'REBOOT' || normalized.startsWith('AT+REBOOT')) {
    return {
      ok: false,
      normalized,
      reason: 'AT+REBOOT restarts the stick and interrupts the bridge link.',
    };
  }
  if (normalized === 'PORT' || normalized.startsWith('AT+PORT')) {
    return {
      ok: false,
      normalized,
      reason: 'AT+PORT changes the stick port interface and can lose the bridge link.',
    };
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
    if (val !== '"8N1"') {
      return { ok: false, normalized, reason: 'AT+COMM only allows "8N1".' };
    }
    return { ok: true, normalized };
  }

  const range = RC9_SET_RANGES[name];
  if (!range) {
    return { ok: false, normalized, reason: `AT+${name}= is not in the RC-9 allow-list.` };
  }
  const num = Number(val);
  if (!/^(0|[1-9]\d*)$/.test(val) || num < range.min || num > range.max) {
    return {
      ok: false,
      normalized,
      reason:
        range.min === range.max
          ? `${name} must be ${range.min}.`
          : `${name} must be from ${range.min} to ${range.max}.`,
    };
  }
  return { ok: true, normalized };
}

export interface Rc9BatchValidation {
  valid: boolean;
  commands: string[];
  errors: Array<{ index: number; command: string; reason: string }>;
  listError: string | null;
}

const RC9_BUDGET_BASE_MS = 9100;
const RC9_BUDGET_LONG_MS = 2000;
const RC9_BUDGET_STD_MS = 1000;
const RC9_BUDGET_MAX_MS = 20000;

/**
 * Validates a batch of 1..8 AT command lines against `RC-9` and `AC-26`.
 */
export function validateRc9AtCommands(rawLines: string[]): Rc9BatchValidation {
  const nonEmpty = rawLines.map((l) => l.trim()).filter(Boolean);
  if (nonEmpty.length === 0) {
    return {
      valid: false,
      commands: [],
      errors: [],
      listError: 'Send 1 to 8 commands of at most 48 characters each.',
    };
  }
  const listError =
    nonEmpty.length > 8 ? 'Send 1 to 8 commands of at most 48 characters each.' : null;
  const commands: string[] = [];
  const errors: Array<{ index: number; command: string; reason: string }> = [];
  let totalMs = RC9_BUDGET_BASE_MS;
  nonEmpty.forEach((line, index) => {
    const res = validateRc9AtCommand(line);
    commands.push(res.normalized);
    if (!res.ok) {
      errors.push({ index, command: line, reason: res.reason });
    } else {
      totalMs +=
        res.normalized === 'AT+VER' || res.normalized === 'AT+HELP'
          ? RC9_BUDGET_LONG_MS
          : RC9_BUDGET_STD_MS;
      if (totalMs > RC9_BUDGET_MAX_MS) {
        errors.push({
          index,
          command: line,
          reason: 'Batch exceeds the 20,000 ms AT command time budget.',
        });
      }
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
  if (!opts.hasPayload)
    return { allowed: false, reason: 'Change at least one setting or enter a command.' };
  if (opts.hasErrors) return { allowed: false, reason: 'Fix validation errors before sending.' };
  if (!opts.acknowledgeFarUnit)
    return { allowed: false, reason: BRIDGE_ADMIN_MESSAGES.farUnitAckRequired };
  return { allowed: true, reason: null };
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
  if (!isValidBridgeHost(draft.serverHost)) {
    errors.serverHost = 'Enter a valid server hostname (no scheme, path, or non-443 port).';
  }
  if (draft.netMode === 'static') {
    if (!draft.ip.trim() || !draft.mask.trim()) {
      if (!draft.ip.trim()) errors.ip = 'A static address needs an IP address and a netmask.';
      if (!draft.mask.trim()) errors.mask = 'A static address needs an IP address and a netmask.';
    }
    if (draft.ip.trim() && !isValidIpv4(draft.ip)) {
      errors.ip = 'Enter an IPv4 address such as 192.0.2.10.';
    }
    if (draft.mask.trim() && !isValidIpv4(draft.mask)) {
      errors.mask = 'Enter an IPv4 address such as 192.0.2.10.';
    }
    if (draft.gw.trim() && !isValidIpv4(draft.gw)) {
      errors.gw = 'Enter an IPv4 address such as 192.0.2.10.';
    }
    if (draft.dns.trim() && !isValidIpv4(draft.dns)) {
      errors.dns = 'Enter an IPv4 address such as 192.0.2.10.';
    }
  }
  const mdnsHostname = (draft.mdnsHostname ?? '').trim();
  if (mdnsHostname && !/^[a-z0-9-]{1,32}$/.test(mdnsHostname)) {
    errors.mdnsHostname = 'Use 1 to 32 characters: lowercase letters, digits and hyphens.';
  }
  const dnsPrimary = (draft.dnsPrimary ?? '').trim();
  const dnsBackup = (draft.dnsBackup ?? '').trim();
  if (dnsPrimary && !isValidIpv4(dnsPrimary)) {
    errors.dnsPrimary = 'Enter an IPv4 address such as 1.1.1.1.';
  }
  if (dnsBackup && !isValidIpv4(dnsBackup)) {
    errors.dnsBackup = 'Enter an IPv4 address such as 8.8.8.8.';
  } else if (dnsBackup && !dnsPrimary) {
    errors.dnsBackup = 'Backup DNS requires a primary DNS address.';
  }
  if (
    draft.ethPhyMode !== undefined &&
    (!Number.isInteger(draft.ethPhyMode) || draft.ethPhyMode < 0 || draft.ethPhyMode > 4)
  ) {
    errors.ethPhyMode = 'Select a valid Ethernet PHY mode.';
  }
  if (draft.watchdogTimeoutS !== undefined) {
    if (
      !Number.isInteger(draft.watchdogTimeoutS) ||
      draft.watchdogTimeoutS < 120 ||
      draft.watchdogTimeoutS > 3600
    ) {
      errors.watchdogTimeoutS = 'Watchdog timeout must be from 120 to 3600 seconds.';
    }
  }
  const ntpServer = (draft.ntpServer ?? '').trim();
  if (ntpServer && (/\s/.test(ntpServer) || ntpServer.length > 64)) {
    errors.ntpServer = 'Enter a valid NTP server hostname or IP.';
  }
  const timezone = (draft.timezone ?? '').trim();
  if (timezone && (/\s/.test(timezone) || timezone.length > 64)) {
    errors.timezone = 'Enter a valid timezone (e.g. America/Chicago or POSIX TZ).';
  }
  const syslogHost = (draft.syslogHost ?? '').trim();
  if (draft.syslogEnabled && !syslogHost) {
    errors.syslogHost = 'Syslog host is required when Syslog is enabled.';
  } else if (syslogHost && (/\s/.test(syslogHost) || syslogHost.length > 64)) {
    errors.syslogHost = 'Enter a valid Syslog host or IP.';
  }
  if (draft.syslogPort !== undefined) {
    if (!Number.isInteger(draft.syslogPort) || draft.syslogPort < 1 || draft.syslogPort > 65535) {
      errors.syslogPort = 'Syslog port must be from 1 to 65535.';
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
  if (draft.netMode !== current.netMode) diff.netMode = draft.netMode;
  if (draft.netMode === 'static') {
    const switchingToStatic = diff.netMode === 'static';
    const nextIp = draft.ip.trim();
    const nextMask = draft.mask.trim();
    const nextGw = draft.gw.trim();
    const nextDns = draft.dns.trim();
    if (switchingToStatic || nextIp !== current.ip) diff.ip = nextIp;
    if (switchingToStatic || nextMask !== current.mask) diff.mask = nextMask;
    if (switchingToStatic ? nextGw !== '' : nextGw !== current.gw) diff.gw = nextGw;
    if (switchingToStatic ? nextDns !== '' : nextDns !== current.dns) diff.dns = nextDns;
  }
  const nextTrimmed = draft.serverHost.trim();
  const curTrimmed = current.serverHost.trim();
  const nextServerHost = parseBridgeAuthority(nextTrimmed) ?? nextTrimmed;
  const curServerHost = parseBridgeAuthority(curTrimmed) ?? curTrimmed;
  if (nextServerHost !== curServerHost) diff.serverHost = nextServerHost;

  if (draft.mdnsEnabled !== undefined && draft.mdnsEnabled !== current.mdnsEnabled) {
    diff.mdnsEnabled = draft.mdnsEnabled;
  }
  if (draft.mdnsHostname !== undefined) {
    const nextMdnsHost = draft.mdnsHostname.trim();
    const curMdnsHost = (current.mdnsHostname ?? '').trim();
    if (nextMdnsHost !== curMdnsHost) diff.mdnsHostname = nextMdnsHost;
  }
  if (draft.dnsPrimary !== undefined) {
    const nextDnsPrimary = draft.dnsPrimary.trim();
    const curDnsPrimary = (current.dnsPrimary ?? '').trim();
    if (nextDnsPrimary !== curDnsPrimary) diff.dnsPrimary = nextDnsPrimary;
  }
  if (draft.dnsBackup !== undefined) {
    const nextDnsBackup = draft.dnsBackup.trim();
    const curDnsBackup = (current.dnsBackup ?? '').trim();
    if (nextDnsBackup !== curDnsBackup) diff.dnsBackup = nextDnsBackup;
  }
  if (draft.ethPhyMode !== undefined && draft.ethPhyMode !== current.ethPhyMode) {
    diff.ethPhyMode = draft.ethPhyMode;
  }
  if (draft.watchdogEnabled !== undefined && draft.watchdogEnabled !== current.watchdogEnabled) {
    diff.watchdogEnabled = draft.watchdogEnabled;
  }
  if (draft.watchdogTimeoutS !== undefined && draft.watchdogTimeoutS !== current.watchdogTimeoutS) {
    diff.watchdogTimeoutS = draft.watchdogTimeoutS;
  }
  if (draft.ntpEnabled !== undefined && draft.ntpEnabled !== current.ntpEnabled) {
    diff.ntpEnabled = draft.ntpEnabled;
  }
  if (draft.ntpServer !== undefined) {
    const nextNtp = draft.ntpServer.trim();
    const curNtp = (current.ntpServer ?? '').trim();
    if (nextNtp !== curNtp) diff.ntpServer = nextNtp;
  }
  if (draft.timezone !== undefined) {
    const nextTz = draft.timezone.trim();
    const curTz = (current.timezone ?? '').trim();
    if (nextTz !== curTz) diff.timezone = nextTz;
  }
  if (draft.syslogEnabled !== undefined && draft.syslogEnabled !== current.syslogEnabled) {
    diff.syslogEnabled = draft.syslogEnabled;
  }
  if (draft.syslogHost !== undefined) {
    const nextSyslogHost = draft.syslogHost.trim();
    const curSyslogHost = (current.syslogHost ?? '').trim();
    if (nextSyslogHost !== curSyslogHost) diff.syslogHost = nextSyslogHost;
  }
  if (draft.syslogPort !== undefined && draft.syslogPort !== current.syslogPort) {
    diff.syslogPort = draft.syslogPort;
  }
  return diff;
}

export const diffBridgeConfig = buildBridgeConfigDiff;

const RESTART_CONFIG_KEYS = new Set([
  'hostname',
  'mdnsEnabled',
  'mdnsHostname',
  'netMode',
  'ipv4Mode',
  'ip',
  'mask',
  'gw',
  'serverHost',
  'wifiSsid',
  'wifiPass',
]);

/** Returns true when a config diff contains any field that requires a bridge restart + 300 s auto-revert trial. */
export function configDiffNeedsRestart(diff: BridgeAdminConfigUpdate): boolean {
  return Object.keys(diff).some((key) => RESTART_CONFIG_KEYS.has(key));
}

export const E220_BAUD_OPTIONS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200] as const;
export const E220_PARITY_OPTIONS = ['8N1', '8O1', '8E1', '8N1 (alt)'] as const;
export const E220_AIR_RATE_OPTIONS = [
  '2.4 Kbps (0)',
  '2.4 Kbps (1)',
  '2.4 Kbps',
  '4.8 Kbps',
  '9.6 Kbps',
  '19.2 Kbps',
  '38.4 Kbps',
  '62.5 Kbps',
] as const;
export const E220_PACKET_SIZE_OPTIONS = [200, 128, 64, 32] as const;
export const E220_WOR_CYCLE_OPTIONS = [500, 1000, 1500, 2000, 2500, 3000, 3500, 4000] as const;

export const E220_DOORKING_PRESET: Omit<
  BridgeE220WriteRequest,
  'address' | 'channel' | 'lbt' | 'worTx' | 'worCycleIdx' | 'key'
> = {
  baudIdx: 4,
  parityIdx: 0,
  airRateIdx: 5,
  packetSizeIdx: 0,
  powerIdx: 0,
  rssiByte: false,
  fixedMode: false,
  channelRssi: false,
};

export function getE220PowerOptions(capDbm: number): readonly [number, number, number, number] {
  return capDbm >= 30 ? [30, 27, 24, 21] : [22, 17, 13, 10];
}

export interface E220BandInfo {
  label: string;
  maxChannel: number;
  stepKhz: number;
}

export function getE220BandInfo(bandCode: number, freqKhz?: number): E220BandInfo {
  if (
    (freqKhz !== undefined && freqKhz >= 800000) ||
    bandCode === 11 ||
    bandCode === 915 ||
    bandCode === 868 ||
    bandCode === 900 ||
    bandCode === 3
  ) {
    return { label: '915 MHz', maxChannel: 81, stepKhz: 1000 };
  }
  if (
    (freqKhz !== undefined && freqKhz >= 200000 && freqKhz < 350000) ||
    bandCode === 230 ||
    bandCode === 2
  ) {
    return { label: '230 MHz', maxChannel: 64, stepKhz: 250 };
  }
  return { label: '433/470 MHz', maxChannel: 83, stepKhz: 1000 };
}

export function computeE220FreqKhz(
  config: Pick<BridgeE220Config, 'freqKhz' | 'channel'> & { bandCode?: number },
  channel: number,
): number {
  const stepKhz = getE220BandInfo(config.bandCode ?? 0, config.freqKhz).stepKhz;
  const baseKhz = config.freqKhz - config.channel * stepKhz;
  return baseKhz + channel * stepKhz;
}

export function validateE220Draft(
  draft: BridgeE220WriteRequest,
  maxChannel: number,
  keyText: string,
): { address?: string; channel?: string; key?: string } {
  const errors: { address?: string; channel?: string; key?: string } = {};
  if (!Number.isInteger(draft.address) || draft.address < 0 || draft.address > 65535) {
    errors.address = 'Address must be from 0 to 65535.';
  }
  if (!Number.isInteger(draft.channel) || draft.channel < 0 || draft.channel > maxChannel) {
    errors.channel = `Channel must be from 0 to ${maxChannel}.`;
  }
  const trimmedKey = keyText.trim();
  if (trimmedKey !== '') {
    const parsedKey = Number(trimmedKey);
    if (
      !/^\d+$/.test(trimmedKey) ||
      !Number.isInteger(parsedKey) ||
      parsedKey < 0 ||
      parsedKey > 65535
    ) {
      errors.key = 'Key must be from 0 to 65535.';
    }
  }
  return errors;
}

export function isE220NoReplyError(err: unknown): boolean {
  if (err instanceof ApiError) {
    if (err.body.code === 'e220_no_reply' || err.body.reason === 'e220_no_reply') return true;
    if (err.message.includes('e220_no_reply')) return true;
  }
  return err instanceof Error
    ? err.message.includes('e220_no_reply')
    : String(err).includes('e220_no_reply');
}

function parseSemverTuple(raw: string): [number, number, number] | null {
  const cleaned = raw.trim().replace(/^v/i, '').split(/[-+]/)[0] ?? '';
  if (!cleaned) return null;
  const parts = cleaned.split('.');
  if (parts.length === 0 || parts.length > 3) return null;
  const nums: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (part === undefined || !/^\d+$/.test(part)) return null;
    nums[i] = Number.parseInt(part, 10);
  }
  return nums;
}

/** Returns true if `latest` is strictly newer than `current` (strips leading `v`, compares numeric `major.minor.patch`). */
export function isNewerVersion(latest: string, current?: string | null): boolean {
  if (!current) return false;
  const a = parseSemverTuple(latest);
  const b = parseSemverTuple(current);
  if (!a || !b) return false;
  if (a[0] !== b[0]) return a[0] > b[0];
  if (a[1] !== b[1]) return a[1] > b[1];
  return a[2] > b[2];
}
