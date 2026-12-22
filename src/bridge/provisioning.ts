/**
 * @module web/ui/bridge/provisioning
 *
 * Carrier-independent NDJSON provisioning protocol helpers (`PC-3`, `PC-5..PC-7`, `PC-15`, `CP-4..CP-7`, `DC-27`)
 * for ESP32-P4 Serial Bridge devices (`p4-eth`, `p4-wifi6`, and `p4-nano`).
 */
import type { BridgeBoardVariant, BridgeKeySource } from '../types.ts';

export const MAX_NDJSON_LINE_BYTES = 2048;
export const BRIDGE_WS_PATH = '/api/bridge/v1';
export const BRIDGE_URL_HOST_MAX = 128;
export const BRIDGE_HOST_MAX_LEN = 131;

export type ProvisioningCarrier = 'ble' | 'serial' | 'lan' | 'lan_sec2';

export const BRIDGE_ERROR_CODES = [
  'invalid_json',
  'unknown_op',
  'field_not_allowed',
  'invalid_server_url',
  'invalid_hostname',
  'invalid_ipv4',
  'invalid_wifi',
  'save_failed',
  'request_too_large',
  'internal_error',
  'session_open',
  'busy',
  'auth_required',
  'auth_locked_out',
  'sec2_auth_failed',
  'sec2_session_expired',
  'sec2_invalid_payload',
  'host_not_allowed',
  'origin_not_allowed',
  'missing_header',
  'unsupported_media_type',
] as const;

export type BridgeErrorCode = (typeof BRIDGE_ERROR_CODES)[number];

const BRIDGE_ERROR_TEXTS: Record<BridgeErrorCode, string> = {
  invalid_json: 'The bridge could not read the request.',
  unknown_op: "The bridge's firmware does not support this.",
  field_not_allowed: 'That field cannot be set this way.',
  invalid_server_url: 'The server address is not valid.',
  invalid_hostname: 'Use 1 to 32 characters: lowercase letters, digits and hyphens.',
  invalid_ipv4: 'Enter a valid IPv4 address.',
  invalid_wifi: 'Check the network name and password (8 to 63 characters, or 64 hex digits).',
  save_failed: 'The bridge could not save the setting.',
  request_too_large: 'The request is too large.',
  internal_error: 'The bridge reported an internal error.',
  session_open: 'The gate is being read or written through this bridge right now. Try again when that has finished.',
  busy: 'The bridge is busy with a radio command or is about to restart. Try again in a moment.',
  auth_required: 'This bridge is linked to a server. Sign in with a one-time grant or the offline local user first.',
  auth_locked_out: 'Too many failed local sign-in attempts. Wait a minute and try again.',
  sec2_auth_failed: 'Local sign-in failed. Check that the grant or offline local user is current and try again.',
  sec2_session_expired: 'The local sign-in session timed out after 5 minutes of inactivity. Start a new session.',
  sec2_invalid_payload: 'The bridge could not read the encrypted request. Sign in again.',
  host_not_allowed: 'The bridge refused the request (host_not_allowed).',
  origin_not_allowed: 'The bridge refused the request (origin_not_allowed).',
  missing_header: 'The bridge refused the request (missing_header).',
  unsupported_media_type: 'The bridge refused the request (unsupported_media_type).',
};

/** Formats a `PC-15` error code into its human-readable `CP-7` message. */
export function formatBridgeErrorText(code: string, field?: string): string {
  if (code === 'field_not_allowed' && field) {
    return `${field} cannot be set this way.`;
  }
  if (Object.prototype.hasOwnProperty.call(BRIDGE_ERROR_TEXTS, code)) {
    return BRIDGE_ERROR_TEXTS[code as BridgeErrorCode];
  }
  return `The bridge reported an error (${code}).`;
}

/** Typed error raised when a bridge returns `ok: false` or a carrier/encoder constraint is violated. */
export class BridgeProvisioningError extends Error {
  readonly code: string;
  readonly field?: string;

  constructor(code: string, field?: string, customMessage?: string) {
    super(customMessage ?? formatBridgeErrorText(code, field));
    this.name = 'BridgeProvisioningError';
    this.code = code;
    if (field !== undefined) this.field = field;
  }
}

export interface BridgeConfigurePayload {
  serverHost?: string;
  serverUrl?: string;
  wifiSsid?: string;
  wifiPass?: string;
  wifiClear?: boolean;
  ethUseStatic?: boolean;
  ethIp?: string;
  ethNetmask?: string;
  ethGateway?: string;
  ethDns?: string;
  hostname?: string;
  /** Explicitly typed as optional unknown so callers attempting to pass `baudRate` are rejected at runtime. */
  baudRate?: unknown;
}

const BASE_CONFIGURE_FIELDS = new Set<string>([
  'serverHost',
  'serverUrl',
  'ethUseStatic',
  'ethIp',
  'ethNetmask',
  'ethGateway',
  'ethDns',
  'hostname',
]);

const WIFI_CONFIGURE_FIELDS = new Set<string>([
  'wifiSsid',
  'wifiPass',
  'wifiClear',
]);

// Keep completion for known values without rejecting new firmware values.
type OpenString<Known extends string> = Known | (string & Record<never, never>);

export interface BridgeProvisionNetwork {
  link: OpenString<'ethernet' | 'wifi' | 'none'>;
  ipv4Mode: OpenString<'dhcp' | 'static'>;
  hostname: string;
}

export interface BridgeProvisionServer {
  host?: string;
  url?: string;
  stage: OpenString<'no_network' | 'dns' | 'tls' | 'upgrade' | 'auth' | 'connected'>;
  state: OpenString<'pending' | 'unassigned' | 'assigned' | 'unknown'>;
}

export interface BridgeProvisionInfo {
  deviceId: string;
  firmware: string;
  boardVariant: OpenString<BridgeBoardVariant>;
  chipRev: string;
  keySource: OpenString<BridgeKeySource>;
  features: string[];
  configured: boolean;
  linked: boolean;
  sec2Required: boolean;
  identifying?: boolean;
  bleReason?: 'unlinked' | 'offline' | 'manual' | null;
  claimCode?: string;
  network: BridgeProvisionNetwork;
  server: BridgeProvisionServer;
  serialReady: boolean;
}

export interface BridgeConfigureResponse {
  ok: true;
  op?: string;
  configured: boolean;
  restart: boolean;
}

const CLAIM_CODE_CLEAN_RE = /^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{8}$/;

/**
 * Normalizes and validates an 8-character Crockford Base32 claim code (`XXXX-XXXX`),
 * excluding `I`, `L`, `O`, and `U`. Returns `null` if invalid.
 */
export function normalizeClaimCode(raw: string): string | null {
  const clean = String(raw ?? '').trim().replace(/[-\s]/g, '').toUpperCase();
  if (!CLAIM_CODE_CLEAN_RE.test(clean)) return null;
  return `${clean.slice(0, 4)}-${clean.slice(4)}`;
}

/** Encodes a `PC-5` `info` request as an `\n`-terminated NDJSON line. */
export function encodeInfoRequest(): string {
  return '{"op":"info"}\n';
}

/** Encodes a `PC-6` `identify` request as an `\n`-terminated NDJSON line. */
export function encodeIdentifyRequest(seconds?: number): string {
  if (seconds !== undefined) {
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 60) {
      throw new BridgeProvisioningError('field_not_allowed', 'seconds', 'Identify duration must be an integer between 1 and 60 seconds.');
    }
    return `${JSON.stringify({ op: 'identify', seconds })}\n`;
  }
  return '{"op":"identify"}\n';
}

/**
 * Validates and encodes a `PC-7` / `CP-5` `configure` command as an `\n`-terminated NDJSON line.
 * Refuses `baudRate` on every carrier, refuses Wi-Fi fields on plain `lan` HTTP or when
 * `!features.includes('wifi')`, and refuses unknown fields.
 */
export function encodeConfigureRequest(
  payload: BridgeConfigurePayload,
  carrier: ProvisioningCarrier,
  features: readonly string[],
): string {
  const hasWifi = features.includes('wifi');
  const body: Record<string, unknown> = { op: 'configure' };

  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (value === undefined) continue;
    if (key === 'baudRate') {
      throw new BridgeProvisioningError('field_not_allowed', 'baudRate');
    }
    if (WIFI_CONFIGURE_FIELDS.has(key)) {
      if (carrier === 'lan' || !hasWifi) {
        throw new BridgeProvisioningError('field_not_allowed', key);
      }
      body[key] = value;
      continue;
    }
    if (!BASE_CONFIGURE_FIELDS.has(key)) {
      throw new BridgeProvisioningError('field_not_allowed', key);
    }
    body[key] = value;
  }

  return `${JSON.stringify(body)}\n`;
}

function asRecord(raw: unknown): Record<string, unknown> | null {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;
}

function throwIfErrorReply(obj: Record<string, unknown>): void {
  if (obj.ok === false) {
    const code = typeof obj.error === 'string' && obj.error ? obj.error : 'internal_error';
    const field = typeof obj.field === 'string' && obj.field ? obj.field : undefined;
    throw new BridgeProvisioningError(code, field);
  }
}

/** Parses a `PC-5` / `DC-27` `info` reply, tolerating unknown fields. */
export function parseBridgeInfoResponse(raw: unknown): BridgeProvisionInfo {
  const obj = asRecord(raw);
  if (!obj) throw new BridgeProvisioningError('invalid_json');
  throwIfErrorReply(obj);
  if (obj.ok !== true) throw new BridgeProvisioningError('invalid_json');

  const deviceId = typeof obj.deviceId === 'string' ? obj.deviceId : '';
  const firmware = typeof obj.firmware === 'string' ? obj.firmware : '';
  const boardVariant = typeof obj.boardVariant === 'string' ? obj.boardVariant : '';
  const chipRev = typeof obj.chipRev === 'string' ? obj.chipRev : '';
  const keySource = typeof obj.keySource === 'string' ? obj.keySource : '';
  if (!deviceId || !boardVariant || !keySource) {
    throw new BridgeProvisioningError('invalid_json');
  }

  const features = Array.isArray(obj.features)
    ? obj.features.filter((f): f is string => typeof f === 'string')
    : [];

  const linked = Boolean(obj.linked);
  const sec2Required = obj.sec2Required !== undefined ? Boolean(obj.sec2Required) : linked;
  const configured = Boolean(obj.configured);
  const serialReady = Boolean(obj.serialReady);

  const netObj = asRecord(obj.network) ?? {};
  const srvObj = asRecord(obj.server) ?? {};

  const info: BridgeProvisionInfo = {
    deviceId,
    firmware,
    boardVariant,
    chipRev,
    keySource,
    features,
    configured,
    linked,
    sec2Required,
    network: {
      link: typeof netObj.link === 'string' ? netObj.link : 'none',
      ipv4Mode: typeof netObj.ipv4Mode === 'string' ? netObj.ipv4Mode : 'dhcp',
      hostname: typeof netObj.hostname === 'string' ? netObj.hostname : '',
    },
    server: {
      ...(typeof srvObj.host === 'string' ? { host: srvObj.host } : {}),
      url: typeof srvObj.url === 'string' ? srvObj.url : '',
      stage: typeof srvObj.stage === 'string' ? srvObj.stage : 'no_network',
      state: typeof srvObj.state === 'string' ? srvObj.state : 'unknown',
    },
    serialReady,
  };

  if (typeof obj.identifying === 'boolean') {
    info.identifying = obj.identifying;
  }
  if (obj.bleReason === null || obj.bleReason === 'unlinked' || obj.bleReason === 'offline' || obj.bleReason === 'manual') {
    info.bleReason = obj.bleReason;
  }
  if (!linked && typeof obj.claimCode === 'string' && obj.claimCode.trim() !== '') {
    const normalized = normalizeClaimCode(obj.claimCode);
    info.claimCode = normalized ?? obj.claimCode.trim();
  }

  return info;
}

/** Parses a `PC-7` `configure` reply, tolerating unknown fields. */
export function parseConfigureResponse(raw: unknown): BridgeConfigureResponse {
  const obj = asRecord(raw);
  if (!obj) throw new BridgeProvisioningError('invalid_json');
  throwIfErrorReply(obj);
  if (obj.ok !== true) throw new BridgeProvisioningError('invalid_json');

  return {
    ok: true,
    ...(typeof obj.op === 'string' ? { op: obj.op } : {}),
    configured: Boolean(obj.configured),
    restart: Boolean(obj.restart),
  };
}

/** Parses a generic `ok: true` reply (e.g. `identify`). */
export function parseOkResponse(raw: unknown): { ok: true } {
  const obj = asRecord(raw);
  if (!obj) throw new BridgeProvisioningError('invalid_json');
  throwIfErrorReply(obj);
  if (obj.ok !== true) throw new BridgeProvisioningError('invalid_json');
  return { ok: true };
}

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const PROMPT_PREFIX_RE = /^(?:dks>\s*)+/;

/**
 * Extracts a JSON object line from a UART0 console line, returning `null` for
 * human console prompts (`dks> `), ESP-IDF log lines, boot banners, or blank lines.
 */
export function extractNdjsonLine(line: string): string | null {
  const stripped = line.replace(ANSI_ESCAPE_RE, '').trim();
  if (!stripped) return null;
  if (stripped.startsWith('{')) return stripped;
  const withoutPrompt = stripped.replace(PROMPT_PREFIX_RE, '').trim();
  if (withoutPrompt.startsWith('{')) return withoutPrompt;
  return null;
}

/**
 * Incrementally reassembles `\n`-delimited NDJSON lines from `Uint8Array` or `string` chunks,
 * enforcing a hard `maxBytes` (default 2,048-byte) cap per line.
 */
export class NdjsonReassembler {
  private readonly maxBytes: number;
  private readonly decoder = new TextDecoder();
  private readonly encoder = new TextEncoder();
  private buffer = '';
  private bufferBytes = 0;

  constructor(maxBytes = MAX_NDJSON_LINE_BYTES) {
    this.maxBytes = maxBytes;
  }

  push(chunk: Uint8Array | string): string[] {
    const text = typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true });
    if (!text) return [];

    const lines: string[] = [];
    let start = 0;

    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 0x0a) {
        let segment = text.slice(start, i);
        if (segment.endsWith('\r')) segment = segment.slice(0, -1);
        const segmentBytes = this.encoder.encode(segment).byteLength;
        const totalBytes = this.bufferBytes + segmentBytes;
        const fullLine = this.buffer + segment;
        this.buffer = '';
        this.bufferBytes = 0;
        start = i + 1;

        if (totalBytes > this.maxBytes) {
          throw new BridgeProvisioningError('request_too_large');
        }
        lines.push(fullLine);
      }
    }

    if (start < text.length) {
      const rem = text.slice(start);
      const remBytes = this.encoder.encode(rem).byteLength;
      if (this.bufferBytes + remBytes > this.maxBytes) {
        this.buffer = '';
        this.bufferBytes = 0;
        throw new BridgeProvisioningError('request_too_large');
      }
      this.buffer += rem;
      this.bufferBytes += remBytes;
    }

    return lines;
  }

  reset(): void {
    this.buffer = '';
    this.bufferBytes = 0;
  }
}

const IPV4_RE = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const LAN_HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const BRIDGE_HOST_CHAR_RE = /^[a-zA-Z0-9.-]+$/;

/** Validates a dotted-quad IPv4 address. */
export function isValidIpv4(value: string): boolean {
  return IPV4_RE.test(String(value ?? '').trim());
}

// Validates a bridge authority (`host` or `host:443`) per DC-1 and firmware `url_host.c`:
// bare host < 128 bytes BEFORE stripping a single trailing FQDN dot; optional `:443` only (<= 131 total).
function parseBridgeAuthority(authority: string): string | null {
  if (!authority || authority.length > BRIDGE_HOST_MAX_LEN) return null;
  for (let i = 0; i < authority.length; i++) {
    const code = authority.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return null;
  }
  if (authority.includes('/') || authority.includes('?') || authority.includes('#') || authority.includes('@')) {
    return null;
  }
  const colonIdx = authority.indexOf(':');
  if (colonIdx !== -1 && authority.indexOf(':', colonIdx + 1) !== -1) return null;
  const rawHost = colonIdx === -1 ? authority : authority.slice(0, colonIdx);
  if (rawHost.length === 0 || rawHost.length >= BRIDGE_URL_HOST_MAX) return null;
  const host = rawHost.length > 1 && rawHost.endsWith('.') ? rawHost.slice(0, -1) : rawHost;
  if (host.startsWith('.') || host.startsWith('-') || host.endsWith('.') || host.endsWith('-')) return null;
  if (!BRIDGE_HOST_CHAR_RE.test(host) || host.includes('..')) return null;
  if (colonIdx !== -1 && authority.slice(colonIdx + 1) !== '443') return null;
  return host.toLowerCase();
}

export const SERVER_HOST_ERROR = 'Enter a valid server hostname (no scheme, path, or non-443 port).';

/** Validates a bare bridge server host (`host` or `host:443`) per `DC-1`. */
export function isValidBridgeHost(value: unknown): value is string {
  return typeof value === 'string' && parseBridgeAuthority(value) !== null;
}

/** Returns an inline validation error for a non-empty bridge server host draft value. */
export function serverHostError(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return isValidBridgeHost(trimmed) ? undefined : SERVER_HOST_ERROR;
}

/** Extracts a lowercase bare hostname from a bridge host or URL (returns `''` if empty/invalid). */
export function hostOf(value: string): string {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return '';
  const direct = parseBridgeAuthority(trimmed);
  if (direct !== null) return direct;
  try {
    const parsed = new URL(trimmed);
    if (!['wss:', 'ws:', 'https:', 'http:'].includes(parsed.protocol)) return '';
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    return parsed.port && parsed.port !== '443' ? `${host}:${parsed.port}` : host;
  } catch {
    return '';
  }
}

/**
 * Validates `hostOrIp` (IPv4 literal or `<hostname>.local` / valid LAN hostname) and `bridgeHost`
 * (`DC-1` bare host or `host:443`) and builds the Local Setup Page handoff URL (`PC-21`, `CP-9`).
 * Emits both `serverHost` and `serverUrl` until pre-5B bridge firmware retires in Wave 6.0b.
 */
export function buildLocalSetupHandoffUrl(hostOrIp: string, bridgeHost: string): string {
  const host = String(hostOrIp ?? '').trim().toLowerCase();
  if (!host || host.length > 253 || /[\s/:?#@[\]\\]/.test(host)) {
    throw new BridgeProvisioningError('invalid_hostname', undefined, 'Enter a valid bridge IPv4 address or .local hostname.');
  }

  if (/^\d+(?:\.\d+)*$/.test(host)) {
    if (!isValidIpv4(host)) {
      throw new BridgeProvisioningError('invalid_ipv4');
    }
  } else if (!LAN_HOSTNAME_RE.test(host)) {
    throw new BridgeProvisioningError('invalid_hostname', undefined, 'Enter a valid bridge IPv4 address or .local hostname.');
  }

  const trimmedHost = String(bridgeHost ?? '').trim();
  const normalizedHost = parseBridgeAuthority(trimmedHost);
  if (normalizedHost === null) {
    throw new BridgeProvisioningError('invalid_server_url', 'serverHost', SERVER_HOST_ERROR);
  }

  const serverUrl = `wss://${normalizedHost}${BRIDGE_WS_PATH}`;
  return `http://${host}/?serverHost=${encodeURIComponent(normalizedHost)}&serverUrl=${encodeURIComponent(serverUrl)}`;
}
