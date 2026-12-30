/**
 * @module web/ui/api
 *
 * Calls to the server's REST API (see web/server.ts). Errors carry the server's { error } message.
 */
import { createContext, useContext, useEffect, useRef } from 'react';
import { normalizeGateCapabilities } from '@rouing/doorking-protocol/contracts';
import { DEVICE_APPROVE_KEY } from './lib/approval-keys.ts';
import type {
  BridgeAdminConfig,
  BridgeAdminConfigUpdate,
  BridgeAdminStatus,
  BridgeAtResult,
  BridgeAuditPage,
  BridgeBoardVariant,
  BridgeConfigTrialStatus,
  BridgeConsoleAuthApproveResult,
  BridgeConsoleAuthInfo,
  BridgeCoredumpSummary,
  BridgeE220Config,
  BridgeE220WriteRequest,
  BridgeLocalAuthGrant,
  BridgeLocalUserReveal,
  BridgeLogLevel,
  BridgeLogsPage,
  BridgeOtaRelease,
  BridgeOtaStatus,
  BridgeOtaUploadInput,
  BridgeRadioInfo,
  BridgeRadioSettings,
  BridgeRtcInfo,
  GateCapabilities,
  GateRole,
  GateShareInvite,
  GithubBridgeOtaImportResult,
  GithubBridgeOtaLatest,
  SystemFamily,
} from './types.ts';

export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
export const TRANSFER_TIMEOUT_MS = 120_000;

export interface RequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

function combineSignal(
  signal?: AbortSignal,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
): AbortSignal | undefined {
  const timeoutSignal =
    timeoutMs > 0 && Number.isFinite(timeoutMs) ? AbortSignal.timeout(timeoutMs) : undefined;
  if (signal && timeoutSignal) return AbortSignal.any([signal, timeoutSignal]);
  return signal ?? timeoutSignal;
}

function parseContentDispositionFilename(headers: Headers, fallback: string): string {
  const disposition = headers.get('content-disposition') ?? '';
  const match = /filename="?([^";\r\n]+)"?/i.exec(disposition);
  return match?.[1]?.trim() || fallback;
}

function requireBridgeSha256(headers: Headers): string {
  const sha256 = headers.get('x-bridge-sha256')?.trim() ?? '';
  if (!SHA256_HEX_RE.test(sha256)) {
    throw new ApiError('Firmware download is missing a valid SHA-256 checksum header.', 502, {});
  }
  return sha256.toLowerCase();
}

export class ApiError extends Error {
  status: number;
  body: Record<string, unknown>;
  code?: string;
  reauthProvider?: boolean;
  constructor(message: string, status: number, body: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.body = body;
    if (typeof body.code === 'string' && body.code) this.code = body.code;
    if (typeof body.reauthProvider === 'boolean') this.reauthProvider = body.reauthProvider;
  }
}

let signedOut = () => {};
/**
 * Called when a request comes back 401 (the session ended), except the sign-in request itself, or 403 because the
 * user must choose a new password first: either way the page reloads the session.
 *
 * @param fn - Callback function to execute.
 */
export function onSignedOut(fn: () => void) {
  signedOut = fn;
}

let stepUp: (reply: Record<string, unknown>) => Promise<boolean> = () => Promise.resolve(false);
let stepping: Promise<boolean> | null = null;
/**
 * Called when a sensitive action comes back 403 { stepUp: true } (a passkey confirmation is needed); resolves true
 * once the user has confirmed, and the request is then sent once more. Requests waiting at the same time share it.
 *
 * @param fn - Callback function to execute.
 */
export function onStepUp(fn: (reply: Record<string, unknown>) => Promise<boolean>) {
  stepUp = fn;
}

/**
 * Api.
 *
 * @param method - `string` value.
 * @param url - Target URL.
 * @param [body] - Parsed JSON request body.
 * @returns Promise resolving to `T`.
 */
export function api<T = unknown>(
  method: string,
  url: string,
  body?: unknown,
  opts?: RequestOptions,
): Promise<T> {
  return call<T>(method, url, body, opts);
}

/**
 * Fetches a binary response (e.g. generated PDF) with the same 401 session-expiry redirect and
 * 403 step-up passkey retry handling as `api()`.
 *
 * @param method - HTTP method.
 * @param url - Target URL.
 * @param [body] - Optional JSON request body.
 * @param [opts] - Optional abort signal and request timeout override.
 * @returns Promise resolving to `{ blob, headers }`.
 */
export async function apiBlob(
  method: string,
  url: string,
  body?: unknown,
  opts?: RequestOptions,
): Promise<{ blob: Blob; headers: Headers }> {
  const res = await fetchWithAuth(method, url, body, false, opts);
  return { blob: await res.blob(), headers: res.headers };
}

async function fetchWithAuth(
  method: string,
  url: string,
  body: unknown,
  retried: boolean,
  opts?: RequestOptions,
): Promise<Response> {
  const res = await fetch(url, {
    method,
    /** The server rejects any POST/PUT without a JSON content-type (415), so set it for every non-GET. */
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: combineSignal(opts?.signal, opts?.timeoutMs),
  });
  if (res.ok) return res;
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (
    (res.status === 401 && !(method === 'POST' && url === '/api/session')) ||
    (res.status === 403 && json.mustChangePassword)
  )
    signedOut();
  if (res.status === 403 && json.stepUp && !retried) {
    if (!stepping) {
      const current: Promise<boolean> = Promise.resolve()
        .then(() => stepUp(json))
        .catch(() => false)
        .finally(() => {
          if (stepping === current) stepping = null;
        });
      stepping = current;
    }
    if (await stepping) return fetchWithAuth(method, url, body, true, opts);
  }
  throw new ApiError(
    typeof json.error === 'string' ? json.error : `HTTP ${res.status}`,
    res.status,
    json,
  );
}

async function call<T>(
  method: string,
  url: string,
  body: unknown,
  opts?: RequestOptions,
): Promise<T> {
  const res = await fetchWithAuth(method, url, body, false, opts);
  if (res.status === 204) return {} as T;
  const text = await res.text();
  if (!text.trim()) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError('Server returned an invalid response', res.status, {});
  }
}

/**
 * Starts an OAuth/SSO/social redirect flow by POSTing to `path`, validating the returned redirect URL
 * uses `https:` or `http:`, and navigating the browser to it.
 */
export async function startAuthRedirect(
  path: string,
  body: Record<string, unknown>,
  invalidUrlMessage = 'Invalid sign-in redirect URL.',
): Promise<void> {
  const { url } = await api<{ url: string }>('POST', path, body);
  const parsed = new URL(url, window.location.origin);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(invalidUrlMessage);
  }
  window.location.assign(parsed.href);
}

export type GateApi = <T = unknown>(
  method: string,
  sub: string,
  body?: unknown,
  opts?: RequestOptions,
) => Promise<T>;

/**
 * Builds a gate-scoped API URL: `/api/gates/<phone><sub>`.
 *
 * @param phone - Gate system phone number (digits or formatted).
 * @param sub - Path suffix starting with `/` (for example `/residents` or `/snapshots/run`).
 * @returns Gate-scoped API path.
 */
export const gateUrl = (phone: string, sub: string) =>
  `/api/gates/${encodeURIComponent(phone)}${sub}`;
/**
 * Gate api.
 *
 * @param phone - Gate system phone number (digits or formatted).
 * @returns `GateApi` result.
 */
export const gateApi =
  (phone: string): GateApi =>
  (method, sub, body, opts) =>
    api(method, gateUrl(phone, sub), body, opts);

/**
 * Gate-scoped remote administration helpers for a Serial Bridge (`Wave 10` routes).
 * Reuses `gateApi()` / `fetchWithAuth()` step-up passkey retry handling.
 *
 * @param phone - Gate system phone number (digits or formatted).
 * @param bridgeId - Registered bridge device ID.
 * @returns Typed remote-administration API methods.
 */
export function bridgeAdminApi(phone: string, bridgeId: string) {
  const base = `/bridges/${encodeURIComponent(bridgeId)}`;
  const gapi = gateApi(phone);
  return {
    getStatus: (signal?: AbortSignal) =>
      gapi<BridgeAdminStatus>('GET', `${base}/status`, undefined, { signal }),
    getConfig: (signal?: AbortSignal) =>
      gapi<BridgeAdminConfig>('GET', `${base}/config`, undefined, { signal }),
    setConfig: (body: BridgeAdminConfigUpdate) =>
      gapi<{ ok: boolean; trialId: string | null; trialSeconds: number; restarting: boolean }>(
        'PUT',
        `${base}/config`,
        body,
      ),
    getConfigTrial: (signal?: AbortSignal) =>
      gapi<BridgeConfigTrialStatus>('GET', `${base}/config/trial`, undefined, { signal }),
    getLogs: (since = 0, max = 2048, signal?: AbortSignal) =>
      gapi<BridgeLogsPage>(
        'GET',
        `${base}/logs?since=${encodeURIComponent(String(since))}&max=${encodeURIComponent(String(max))}`,
        undefined,
        { signal },
      ),
    restart: () =>
      gapi<{ ok: boolean; restarting: boolean }>('POST', `${base}/restart`, { confirm: true }),
    getRadio: (signal?: AbortSignal) =>
      gapi<BridgeRadioInfo>('GET', `${base}/radio`, undefined, { signal }),
    setRadio: (body: BridgeRadioSettings & { farUnitAcknowledged: true }) =>
      gapi<BridgeAtResult>('PUT', `${base}/radio`, body),
    runRadioAt: (body: { commands: string[]; farUnitAcknowledged: true }) =>
      gapi<BridgeAtResult>('POST', `${base}/radio/at`, body),
    recoverRadio: () => gapi<BridgeAtResult>('POST', `${base}/radio/recover`, {}),
    issueLocalAuthGrant: (ttlS?: number) =>
      gapi<BridgeLocalAuthGrant>(
        'POST',
        `${base}/local-auth-grant`,
        ttlS !== undefined ? { ttlS } : {},
      ),
    revealLocalUser: () => gapi<BridgeLocalUserReveal>('POST', `${base}/local-user/reveal`, {}),
    getAudit: (limit = 50, before?: number | null, signal?: AbortSignal) => {
      const params = new URLSearchParams({ limit: String(limit) });
      if (before !== undefined && before !== null) params.set('before', String(before));
      return gapi<BridgeAuditPage>('GET', `${base}/audit?${params.toString()}`, undefined, {
        signal,
      });
    },
    startOta: (releaseId: string) =>
      gapi<{
        releaseId: string;
        boardVariant: BridgeBoardVariant;
        version: string;
        status: string;
      }>('POST', `${base}/ota/start`, { releaseId, confirm: true }),
    getOtaStatus: (signal?: AbortSignal) =>
      gapi<{ ota: BridgeOtaStatus | null }>('GET', `${base}/ota/status`, undefined, { signal }),
    abortOta: () => gapi<{ aborted: boolean }>('POST', `${base}/ota/abort`, {}),
  };
}

/** Reads E220 LoRa radio configuration from a DSD TECH SH-L1A attached to the bridge. */
export async function getBridgeE220Config(
  gatePhone: string,
  bridgeId: string,
  signal?: AbortSignal,
): Promise<BridgeE220Config> {
  const reply = await api<{ e220: BridgeE220Config }>(
    'GET',
    gateUrl(gatePhone, `/bridges/${encodeURIComponent(bridgeId)}/admin/e220`),
    undefined,
    { signal },
  );
  return reply.e220;
}

/** Writes E220 LoRa radio configuration to a DSD TECH SH-L1A attached to the bridge (step-up passkey). */
export async function setBridgeE220Config(
  gatePhone: string,
  bridgeId: string,
  body: BridgeE220WriteRequest,
): Promise<BridgeE220Config> {
  const reply = await api<{ e220: BridgeE220Config }>(
    'PUT',
    gateUrl(gatePhone, `/bridges/${encodeURIComponent(bridgeId)}/admin/e220`),
    body,
  );
  return reply.e220;
}

/** Enables or disables Bluetooth provisioning (BLE) on the bridge (`POST .../admin/ble`). */
export async function setBridgeBle(
  gatePhone: string,
  bridgeId: string,
  enabled: boolean,
): Promise<{ ok: boolean; bleActive: boolean }> {
  const reply = await api<{ ble: { enabled: boolean } }>(
    'POST',
    gateUrl(gatePhone, `/bridges/${encodeURIComponent(bridgeId)}/admin/ble`),
    { enabled },
  );
  return {
    ok: true,
    bleActive: reply.ble.enabled,
  };
}

/** Reads the bridge hardware clock (RTC) and SNTP sync state (`GET .../admin/rtc`). */
export async function getBridgeRtc(
  gatePhone: string,
  bridgeId: string,
  signal?: AbortSignal,
): Promise<BridgeRtcInfo> {
  const reply = await api<{ rtc: BridgeRtcInfo }>(
    'GET',
    gateUrl(gatePhone, `/bridges/${encodeURIComponent(bridgeId)}/admin/rtc`),
    undefined,
    { signal },
  );
  return reply.rtc;
}

/** Sets the bridge hardware clock (RTC) from a Unix epoch in seconds (`PUT .../admin/rtc`). */
export async function setBridgeRtc(
  gatePhone: string,
  bridgeId: string,
  epoch: number,
): Promise<BridgeRtcInfo> {
  const reply = await api<{ rtc: BridgeRtcInfo }>(
    'PUT',
    gateUrl(gatePhone, `/bridges/${encodeURIComponent(bridgeId)}/admin/rtc`),
    { epoch },
  );
  return reply.rtc;
}

/** Sets runtime ESP_LOG verbosity for a tag (or `*`) on the bridge (`POST .../admin/loglevel`). */
export async function setBridgeLogLevel(
  gatePhone: string,
  bridgeId: string,
  tag: string,
  level: BridgeLogLevel,
): Promise<{ tag: string; level: BridgeLogLevel }> {
  const reply = await api<{ loglevel: { tag: string; level: BridgeLogLevel } }>(
    'POST',
    gateUrl(gatePhone, `/bridges/${encodeURIComponent(bridgeId)}/admin/loglevel`),
    { tag, level },
  );
  return reply.loglevel;
}

/** Reads stored crash core dump summary metadata (`GET .../admin/coredump?format=json`). */
export async function getBridgeCoredumpSummary(
  gatePhone: string,
  bridgeId: string,
  signal?: AbortSignal,
): Promise<BridgeCoredumpSummary> {
  const reply = await api<{ coredump: BridgeCoredumpSummary }>(
    'GET',
    gateUrl(gatePhone, `/bridges/${encodeURIComponent(bridgeId)}/admin/coredump?format=json`),
    undefined,
    { signal },
  );
  return reply.coredump;
}

/** Downloads the stored crash core dump ELF binary without touching the DOM. */
export async function downloadBridgeCoredump(
  gatePhone: string,
  bridgeId: string,
  signal?: AbortSignal,
): Promise<{ blob: Blob; filename: string }> {
  const { blob, headers } = await apiBlob(
    'GET',
    gateUrl(gatePhone, `/bridges/${encodeURIComponent(bridgeId)}/admin/coredump`),
    undefined,
    { signal, timeoutMs: TRANSFER_TIMEOUT_MS },
  );
  const filename = parseContentDispositionFilename(headers, `coredump-${bridgeId}.elf`);
  return { blob, filename };
}

/** Erases the stored crash core dump from the bridge (`DELETE .../admin/coredump`). */
export async function eraseBridgeCoredump(
  gatePhone: string,
  bridgeId: string,
  signal?: AbortSignal,
): Promise<{ erased: boolean }> {
  return api<{ erased: boolean }>(
    'DELETE',
    gateUrl(gatePhone, `/bridges/${encodeURIComponent(bridgeId)}/admin/coredump`),
    undefined,
    { signal },
  );
}

/** Lists bridge OTA firmware releases, optionally filtered by `boardVariant` and `gatePhone` (`AC-35`, `R-1=B`). */
export function listBridgeOtaReleases(opts?: {
  boardVariant?: BridgeBoardVariant | null;
  gatePhone?: string | null;
  signal?: AbortSignal;
}) {
  const params = new URLSearchParams();
  if (opts?.boardVariant) params.set('boardVariant', opts.boardVariant);
  if (opts?.gatePhone) params.set('gatePhone', opts.gatePhone);
  const qs = params.toString() ? `?${params.toString()}` : '';
  return api<{ releases: BridgeOtaRelease[] }>(
    'GET',
    `/api/admin/bridge-ota/releases${qs}`,
    undefined,
    { signal: opts?.signal },
  );
}

/** Uploads a global bridge OTA firmware release (`AC-35`, server-admin + step-up). */
export function uploadBridgeOtaRelease(body: BridgeOtaUploadInput, signal?: AbortSignal) {
  return api<{ release: BridgeOtaRelease }>('POST', '/api/admin/bridge-ota/releases', body, {
    signal,
    timeoutMs: TRANSFER_TIMEOUT_MS,
  });
}

/** Uploads a gate-scoped custom bridge OTA firmware release (`R-1=B`, gate-admin + step-up). */
export function uploadGateBridgeOtaRelease(
  phone: string,
  body: BridgeOtaUploadInput,
  signal?: AbortSignal,
) {
  return api<{ release: BridgeOtaRelease }>('POST', gateUrl(phone, '/bridges/ota/releases'), body, {
    signal,
    timeoutMs: TRANSFER_TIMEOUT_MS,
  });
}

/** Lists pending incoming gate share invitations for the signed-in user (`R-1=B`). */
export function listMyShareInvites(signal?: AbortSignal) {
  return api<{ invites: GateShareInvite[] }>('GET', '/api/me/share-invites', undefined, {
    signal,
  });
}

/** Accepts a pending incoming gate share invitation (`R-1=B`; admin invites require step-up). */
export function acceptShareInvite(id: string, signal?: AbortSignal) {
  return api<{ shareInvite: GateShareInvite }>(
    'POST',
    `/api/me/share-invites/${encodeURIComponent(id)}/accept`,
    {},
    { signal },
  );
}

/** Declines a pending incoming gate share invitation (`R-1=B`). */
export function declineShareInvite(id: string, signal?: AbortSignal) {
  return api<{ shareInvite: GateShareInvite }>(
    'POST',
    `/api/me/share-invites/${encodeURIComponent(id)}/decline`,
    {},
    { signal },
  );
}

/** Permanently deletes the signed-in user account (`R-7=B`, step-up or fresh social/SSO login). */
export function deleteMe(signal?: AbortSignal) {
  return api<{ deleted: boolean }>('DELETE', '/api/me', { confirm: true }, { signal });
}

/** Fetches the latest bridge OTA firmware release metadata from GitHub Releases. */
export function getGithubLatestBridgeOta(refresh = false, signal?: AbortSignal) {
  return api<GithubBridgeOtaLatest>(
    'GET',
    `/api/bridge/ota-releases/github-latest${refresh ? '?refresh=1' : ''}`,
    undefined,
    { signal },
  );
}

export interface GithubMergedBridgeFirmware {
  bytes: Uint8Array;
  version: string;
  variant: string;
  sha256: string;
}

export interface GithubBridgeAppBinary {
  bytes: Uint8Array;
  version: string;
  sha256: string;
  filename: string;
}

/** Downloads a merged `*-merged.bin` firmware image from GitHub Releases via the API proxy. */
export async function fetchGithubMergedBridgeFirmware(
  variant: BridgeBoardVariant,
  tag?: string,
  signal?: AbortSignal,
): Promise<GithubMergedBridgeFirmware> {
  const qs = tag?.trim() ? `?tag=${encodeURIComponent(tag.trim())}` : '';
  const url = `/api/bridge/ota-releases/github-merged/${encodeURIComponent(variant)}${qs}`;
  const res = await fetchWithAuth('GET', url, undefined, false, {
    signal,
    timeoutMs: TRANSFER_TIMEOUT_MS,
  });
  const sha256 = requireBridgeSha256(res.headers);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const version = res.headers.get('x-bridge-version') ?? tag?.trim() ?? '';
  const resolvedVariant = res.headers.get('x-bridge-variant') ?? variant;
  return { bytes, version, variant: resolvedVariant, sha256 };
}

/** Downloads an app-only `.bin` firmware image from GitHub Releases for a gate's bridge OTA/USB update. */
export async function fetchGithubBridgeAppBinary(
  gatePhone: string,
  variant: BridgeBoardVariant | (string & {}),
  version?: string,
  signal?: AbortSignal,
): Promise<GithubBridgeAppBinary> {
  const params = new URLSearchParams({ variant: String(variant) });
  if (version?.trim()) params.set('version', version.trim());
  const url = `${gateUrl(gatePhone, '/bridges/github-ota/app-bin')}?${params.toString()}`;
  const res = await fetchWithAuth('GET', url, undefined, false, {
    signal,
    timeoutMs: TRANSFER_TIMEOUT_MS,
  });
  const sha256 = requireBridgeSha256(res.headers);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const resolvedVersion = res.headers.get('x-bridge-version') ?? version?.trim() ?? '';
  const filename = parseContentDispositionFilename(res.headers, `dks-bridge-${variant}.bin`);
  return { bytes, version: resolvedVersion, sha256, filename };
}

/** Imports bridge OTA firmware release(s) from GitHub Releases onto the server (step-up passkey). */
export function importGithubBridgeOta(
  body: { tag?: string; boardVariant?: string },
  signal?: AbortSignal,
) {
  return api<GithubBridgeOtaImportResult>('POST', '/api/bridge/ota-releases/github-import', body, {
    signal,
    timeoutMs: TRANSFER_TIMEOUT_MS,
  });
}

/** Fetches bridge console sign-in approval details for a device code (`AC-33`). */
export function getBridgeConsoleAuth(code: string, signal?: AbortSignal) {
  return api<BridgeConsoleAuthInfo>(
    'GET',
    `/api/bridge/console-auth/${encodeURIComponent(code)}`,
    undefined,
    { signal },
  );
}

/** Approves or denies a bridge console sign-in request (`AC-33`). */
export function approveBridgeConsoleAuth(code: string, body: { approve: boolean; name?: string }) {
  return api<BridgeConsoleAuthApproveResult>(
    'POST',
    `/api/bridge/console-auth/${encodeURIComponent(code)}/approve`,
    body,
  );
}

export interface PendingBridgeStatus {
  deviceId: string;
  ready: boolean;
  alreadyRegistered?: boolean;
  boardVariant?: string | null;
  firmware?: string | null;
}

/** Checks whether an unlinked bridge has connected to the server and is ready to be claimed. */
export function getPendingBridgeStatus(gatePhone: string, deviceId: string, signal?: AbortSignal) {
  return api<PendingBridgeStatus>(
    'GET',
    `/api/gates/${encodeURIComponent(gatePhone)}/bridges/pending/${encodeURIComponent(deviceId)}`,
    undefined,
    { signal },
  );
}

/**
 * Error text.
 *
 * @param err - Caught error value.
 * @returns Computed result.
 */
export const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The signed-in user's role on the open gate (`admin`, `editor`, or `readonly`). */
export const GateRoleContext = createContext<GateRole>('readonly');
/** True when the signed-in user is a gate admin (may send to gate, control live relays, manage users/login/webhooks). */
export const useIsAdmin = () => useContext(GateRoleContext) === 'admin';

/** Normalizes a gate payload's capabilities at JSON ingress using its systemFamily as fallback. */
export function normalizeGateInfo<
  T extends { systemFamily?: SystemFamily; capabilities?: Partial<GateCapabilities> | null },
>(gate: T): T & { capabilities: GateCapabilities } {
  return {
    ...gate,
    capabilities: normalizeGateCapabilities(gate.capabilities, gate.systemFamily),
  };
}

/** Active gate capabilities provided by GateApp (null outside a gate view). */
export const GateCapabilitiesContext = createContext<GateCapabilities | null>(null);
/** Reads the active gate's capabilities from context, or null if not inside a gate view. */
export const useGateCapabilities = (): GateCapabilities | null =>
  useContext(GateCapabilitiesContext);

/**
 * True on a gate the signed-in user may only view (role readonly): edit controls are hidden or disabled. The server
 * refuses changes anyway.
 */
export const ReadOnlyContext = createContext(false);
/**
 * Use read only.
 *
 * @returns Computed result.
 */
export const useReadOnly = () => useContext(ReadOnlyContext);

/**
 * Called after a page saved to the working copy, so the gate's state (matches the gate / changes not sent) and Send to
 * gate follow it (GateApp reloads its data).
 */
export const WorkingCopySavedContext = createContext<() => Promise<void> | void>(() => {});

/** Unsaved working-copy draft controls registered by the active settings page and surfaced in the Gate menu. */
export interface DraftActions {
  unsaved: number;
  blocked?: string;
  save: () => Promise<void>;
  discard: () => void;
}

export const DraftActionsContext = createContext<(actions: DraftActions | null) => void>(() => {});

/**
 * Registers the current settings page's Save/Discard working-copy actions with the Gate menu (mobile bottom bar
 * Gate sheet and desktop sidebar Gate connection), clearing them on unmount.
 */
export function useDraftActions(actions: DraftActions | null) {
  const register = useContext(DraftActionsContext);
  const saveRef = useRef(actions?.save);
  const discardRef = useRef(actions?.discard);
  saveRef.current = actions?.save;
  discardRef.current = actions?.discard;
  const active = actions !== null;
  const unsaved = actions?.unsaved ?? 0;
  const blocked = actions?.blocked;
  useEffect(() => {
    if (!active) {
      register(null);
      return;
    }
    register({
      unsaved,
      blocked,
      save: () => (saveRef.current ? saveRef.current() : Promise.resolve()),
      discard: () => {
        discardRef.current?.();
      },
    });
  }, [register, active, unsaved, blocked]);
  useEffect(() => () => register(null), [register]);
}

/**
 * Per-browser settings in localStorage. Never holds a password or master code.
 *
 * @param key - Lookup key, API key, or setting key.
 * @param def - `T` value.
 * @returns `T` result.
 */
export function lsGet<T>(key: string, def: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? def : (JSON.parse(v) as T);
  } catch {
    return def;
  }
}
/**
 * Ls set.
 *
 * @param key - Lookup key, API key, or setting key.
 * @param value - Input value.
 */
export function lsSet(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage blocked */
  }
}

export interface InitialEmailLink {
  kind: 'verify' | 'reset' | 'invite';
  token: string;
}

export interface SocialHashNotice {
  ok: boolean;
  scope: 'auth' | 'link';
  text: string;
}

export interface InitialHashState {
  link: InitialEmailLink | null;
  ssoNotice: { ok: boolean; text: string } | null;
  socialNotice: SocialHashNotice | null;
  approvalNotice: boolean;
}

export interface InitialHashEnv {
  location: Pick<Location, 'hash' | 'pathname' | 'search'>;
  history: Pick<History, 'replaceState'>;
  storage?: Pick<Storage, 'setItem'>;
  approvalKey?: string;
}

const SSO_ERROR_ALLOWLIST: readonly [RegExp, string][] = [
  [
    /expired or was already used/i,
    'This sign-in link has expired or was already used. Please try signing in again.',
  ],
  [
    /another browser or tab/i,
    'This sign-in was started in another browser or tab. Please try again in the same window.',
  ],
  [
    /already linked to another user/i,
    'This work account is already linked to another DoorKing user.',
  ],
  [/invitation was already used/i, 'This invitation was already used. Please sign in instead.'],
  [
    /no account (?:linked|for)/i,
    'No DoorKing account is linked to this work account. Ask a gate admin to invite you or link it in User Settings.',
  ],
  [
    /domain|allowed|isn't verified|not verified/i,
    'This email domain or unverified work account is not permitted to sign in here.',
  ],
  [/resident portal/i, 'Single sign-on is not available for Resident Portal accounts.'],
  [
    /fresh sign-in|hours old|auth_time/i,
    'Your work account requires a fresh sign-in. Sign out of your provider and try again.',
  ],
  [
    /sign in again, then link/i,
    'Please sign in again, then link your work account from User Settings.',
  ],
  [/unknown sign-in provider/i, 'Unknown sign-in provider.'],
  [
    /didn't sign you in|couldn't be checked/i,
    'The single sign-on provider did not complete sign-in. Please try again.',
  ],
];

export const SSO_GENERIC_ERROR = 'Single sign-on could not be completed. Please try again.';

export function mapSsoError(raw: string): string {
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    /* fall back to generic */
  }
  const trimmed = decoded.trim();
  if (!trimmed) return SSO_GENERIC_ERROR;
  for (const [pattern, safeMessage] of SSO_ERROR_ALLOWLIST) {
    if (pattern.test(trimmed)) return safeMessage;
  }
  return SSO_GENERIC_ERROR;
}

const SOCIAL_ERROR_ALLOWLIST: readonly [RegExp, string][] = [
  [
    /expired|already used/i,
    'This sign-in link has expired or was already used. Please try signing in again.',
  ],
  [
    /another browser or tab/i,
    'This sign-in was started in another browser or tab. Please try again in the same window.',
  ],
  [
    /already linked to another user/i,
    'This social account is already linked to another DoorKing user.',
  ],
  [/already been accepted/i, 'This invitation has already been accepted. Please sign in instead.'],
  [/different (?:community )?gate/i, 'This invitation belongs to a different community gate.'],
  [
    /resident portal invitations/i,
    'Social sign-in is only available for Resident Portal invitations.',
  ],
  [
    /invitation/i,
    'This invitation link is invalid, used, or expired. Ask your property manager to send a new one.',
  ],
  [/not enabled for this gate/i, 'Social sign-in is not enabled for this gate.'],
  [
    /also manages gates as staff|belongs to a staff/i,
    'This email belongs to an account that manages gates as staff. Sign in with your password, passkey, or staff SSO and link this social login in Account Settings.',
  ],
  [
    /limited to resident portal|only available for resident portal/i,
    'Social sign-in is limited to Resident Portal access. Sign in with your password, passkey, or staff SSO.',
  ],
  [
    /no resident portal account linked/i,
    'No Resident Portal account is linked to this social login. Accept your community invitation link or sign in with your password and link it in Account Settings.',
  ],
  [/sign in first to link/i, 'Sign in first to link a social account in Account Settings.'],
  [
    /provider is not available|not available right now/i,
    'That social sign-in provider is not available right now.',
  ],
  [
    /didn't sign you in|authorization code|didn't say who you are|could not be verified|could not start|sign-in failed/i,
    'Social sign-in could not be completed. Please try again.',
  ],
];

const SOCIAL_PROVIDER_LABELS: Record<string, string> = {
  google: 'Google',
  microsoft: 'Microsoft',
  apple: 'Apple',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
};

export const SOCIAL_GENERIC_ERROR = 'Social sign-in could not be completed. Please try again.';

export function mapSocialError(raw: string): string {
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    /* fall back to generic */
  }
  const trimmed = decoded.trim();
  if (!trimmed) return SOCIAL_GENERIC_ERROR;
  for (const [pattern, safeMessage] of SOCIAL_ERROR_ALLOWLIST) {
    if (pattern.test(trimmed)) return safeMessage;
  }
  return SOCIAL_GENERIC_ERROR;
}

export function formatSocialLinkedNotice(raw: string): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return 'Social sign-in was linked to your account.';
  }
  const key = decoded.trim().toLowerCase();
  const label = SOCIAL_PROVIDER_LABELS[key];
  return label
    ? `${label} was linked to your account.`
    : 'Social sign-in was linked to your account.';
}

/**
 * Parses and immediately scrubs one-time hash parameters (`#verify=`, `#reset=`, `#invite=`, `#approve=`, `#sso=`,
 * `#sso-error=`, `#social-error=`, `#social-link-error=`, `#social-linked=`) so tokens never linger in the URL bar or browser history.
 */
export function consumeInitialHash(env: InitialHashEnv): InitialHashState {
  const { location, history, storage, approvalKey = DEVICE_APPROVE_KEY } = env;
  const hash = location.hash;
  let link: InitialEmailLink | null = null;
  let ssoNotice: { ok: boolean; text: string } | null = null;
  let socialNotice: SocialHashNotice | null = null;
  let approvalNotice = false;
  let shouldScrub = false;

  const linkMatch = /^#(verify|reset|invite)=([A-Za-z0-9_-]+)$/.exec(hash);
  if (linkMatch?.[1] && linkMatch[2]) {
    link = { kind: linkMatch[1] as InitialEmailLink['kind'], token: linkMatch[2] };
    shouldScrub = true;
  } else {
    const approveMatch = /^#approve=([A-Za-z0-9-]{8,12})$/.exec(hash);
    if (approveMatch?.[1]) {
      try {
        storage?.setItem(approvalKey, approveMatch[1]);
      } catch {
        /* storage blocked */
      }
      approvalNotice = true;
      shouldScrub = true;
    } else {
      const ssoMatch = /^#sso(-error)?=(.*)$/.exec(hash);
      const socialMatch = ssoMatch ? null : /^#social-(error|link-error|linked)=(.*)$/.exec(hash);
      if (ssoMatch) {
        ssoNotice = ssoMatch[1]
          ? { ok: false, text: mapSsoError(ssoMatch[2] ?? '') }
          : { ok: true, text: 'The sign-in was linked to your account.' };
        shouldScrub = true;
      } else if (socialMatch) {
        const kind = socialMatch[1];
        const rawVal = socialMatch[2] ?? '';
        socialNotice =
          kind === 'linked'
            ? { ok: true, scope: 'link', text: formatSocialLinkedNotice(rawVal) }
            : {
                ok: false,
                scope: kind === 'link-error' ? 'link' : 'auth',
                text: mapSocialError(rawVal),
              };
        shouldScrub = true;
      }
    }
  }

  if (shouldScrub) {
    history.replaceState(null, '', location.pathname + location.search);
  }
  return { link, ssoNotice, socialNotice, approvalNotice };
}
