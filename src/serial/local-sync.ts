/// <reference path="./web-serial.d.ts" />
/**
 * @module web/ui/serial/local-sync
 *
 * High-level browser Web Serial orchestrators that bridge a locally connected DoorKing Series-30
 * board to the DoorKing REST API (`/api/gates/:phone/local-sync/*`, `/api/gates/local-serial`,
 * `/api/gates/:phone/login/local-serial`).
 *
 * Security invariants:
 * - `masterCode` is NEVER persisted in React state, DOM, `localStorage`, `sessionStorage`, or console logs;
 *   it lives solely as a local variable inside the active async call.
 * - Callers MUST call `requestSerialPort()` inside the direct user click handler BEFORE invoking any
 *   orchestrator here so transient user activation is never lost across network/step-up awaits.
 */
import { api, ApiError, errorText, gateUrl, lsGet, lsSet } from '../api.ts';
import type { GateLogin } from '../types.ts';
import {
  getRelayCodes,
  pullResidentsImage,
  pullTransactionsImage,
  sendResidentsImage,
  setRelayCodes,
  type Series30Timing,
} from './series30-stream.ts';
import {
  openWebSerialSession,
  type SerialBaudRate,
  type SerialFlowControl,
} from './web-serial-stream.ts';

const BASE64_CHUNK_BYTES = 8192;
const HEARTBEAT_INTERVAL_MS = 25_000;
const MAX_CLIENT_LOG_LINES = 200;
const MAX_HEARTBEAT_LOG_LINES = 50;

export type LocalSyncPhase = 'connecting' | 'reading' | 'writing' | 'verifying' | 'committing';
export type ChangedBlocksSummary = Record<string, number[]> | number[];

export interface WebSerialPrefs {
  baudRate: SerialBaudRate;
  flowControl: SerialFlowControl;
}

export interface LocalSyncBeginReply {
  leaseId: string;
  what: 'residents' | 'transactions' | 'send' | 'relays';
  expiresAt: string;
  masterCode?: string;
  serialBaud: number;
  sendImageB64?: string;
  changedBlocks?: ChangedBlocksSummary;
  residentCounts?: number[];
}

export interface LocalSyncCompleteReply {
  ok: true;
  summary: string;
  log: string[];
  stats?: { added?: number; kept?: number; gap?: boolean; conflicts?: number };
}

export interface LocalSyncOptions {
  port: SerialPort;
  baudRate: SerialBaudRate;
  flowControl: SerialFlowControl;
  signal?: AbortSignal;
  timing?: Partial<Series30Timing>;
  heartbeatIntervalMs?: number;
  onLog?: (line: string) => void;
  onPhase?: (phase: LocalSyncPhase) => void;
  onProgress?: (percent: number | null) => void;
}

export interface WebSerialSendOptions extends LocalSyncOptions {
  expectedChangedBlocks?: ChangedBlocksSummary;
}

/**
 * Encodes a binary Uint8Array to base64 in 8 KB chunks (avoids call-stack overflow on 131,072-byte images).
 */
export function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_BYTES) {
    const end = Math.min(offset + BASE64_CHUNK_BYTES, bytes.length);
    let chunk = '';
    for (let i = offset; i < end; i++) {
      chunk += String.fromCharCode(bytes[i]);
    }
    parts.push(chunk);
  }
  return btoa(parts.join(''));
}

/** Decodes a base64 string into a Uint8Array. */
export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

const prefsKey = (phone: string) => `dk.webSerial.${phone}`;

/** Loads persisted per-gate Web Serial baud rate and flow control preferences from localStorage. */
export function loadWebSerialPrefs(phone: string, fallbackBaud?: number): WebSerialPrefs {
  const defaultBaud: SerialBaudRate = fallbackBaud === 9600 ? 9600 : 19200;
  const saved = lsGet<Partial<WebSerialPrefs> | null>(prefsKey(phone), null);
  const baudRate: SerialBaudRate = saved?.baudRate === 9600 || saved?.baudRate === 19200 ? saved.baudRate : defaultBaud;
  const flowControl: SerialFlowControl = saved?.flowControl === 'none' || saved?.flowControl === 'hardware'
    ? saved.flowControl
    : 'hardware';
  return { baudRate, flowControl };
}

/** Persists per-gate Web Serial baud rate and flow control preferences in localStorage (never masterCode). */
export function saveWebSerialPrefs(phone: string, prefs: WebSerialPrefs): void {
  lsSet(prefsKey(phone), { baudRate: prefs.baudRate, flowControl: prefs.flowControl });
}

interface ActiveLeaseHandle {
  setPhase: (phase: LocalSyncPhase) => void;
  pushLog: (line: string) => void;
  getLogs: () => string[];
  sendHeartbeatNow: (logLine?: string) => Promise<void>;
  release: (reason?: { error?: string }) => Promise<void>;
  markCompleted: () => void;
}

function sanitizeLogLine(line: string): string {
  return String(line).replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 200);
}

function formatChangedBlocks(blocks: ChangedBlocksSummary | undefined): { count: number; detail: string; canonical: string } {
  if (!blocks) return { count: 0, detail: '', canonical: '' };
  if (Array.isArray(blocks)) {
    const sorted = [...blocks].sort((a, b) => a - b);
    const detail = `${blocks.slice(0, 12).join(', ')}${blocks.length > 12 ? ', ...' : ''}`;
    return { count: blocks.length, detail, canonical: JSON.stringify(sorted) };
  }
  const entries = Object.entries(blocks)
    .filter(([, list]) => Array.isArray(list) && list.length > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  const flatItems: string[] = [];
  const canonicalEntries: [string, number[]][] = [];
  for (const [file, list] of entries) {
    const sorted = [...list].sort((a, b) => a - b);
    canonicalEntries.push([file, sorted]);
    for (const block of list) flatItems.push(`${file}#${block}`);
  }
  const detail = `${flatItems.slice(0, 12).join(', ')}${flatItems.length > 12 ? ', ...' : ''}`;
  return { count: flatItems.length, detail, canonical: JSON.stringify(canonicalEntries) };
}

function attachLeaseLifecycle(
  phone: string,
  leaseId: string,
  opts: Pick<LocalSyncOptions, 'onLog' | 'onPhase' | 'heartbeatIntervalMs'>,
): ActiveLeaseHandle {
  let active = true;
  let phase: LocalSyncPhase = 'connecting';
  const pendingLogLines: string[] = [];
  const logs: string[] = [];
  const leasePath = `/local-sync/${encodeURIComponent(leaseId)}`;
  const leaseFullUrl = gateUrl(phone, leasePath);

  const pushLog = (line: string) => {
    const clean = sanitizeLogLine(line);
    if (!clean) return;
    logs.push(clean);
    if (logs.length > MAX_CLIENT_LOG_LINES) logs.shift();
    pendingLogLines.push(clean);
    if (pendingLogLines.length > MAX_HEARTBEAT_LOG_LINES) pendingLogLines.shift();
    opts.onLog?.(clean);
  };

  const setPhase = (next: LocalSyncPhase) => {
    phase = next;
    opts.onPhase?.(next);
  };

  const sendHeartbeatNow = async (logLine?: string) => {
    if (!active) return;
    const batch = pendingLogLines.splice(0, pendingLogLines.length);
    if (logLine) {
      const clean = sanitizeLogLine(logLine);
      if (clean && batch[batch.length - 1] !== clean) {
        batch.push(clean);
        if (batch.length > MAX_HEARTBEAT_LOG_LINES) batch.shift();
      }
    }
    const heartbeatPhase = phase === 'committing' ? 'verifying' : phase;
    await api('POST', gateUrl(phone, `${leasePath}/heartbeat`), {
      phase: heartbeatPhase,
      ...(batch.length > 0 ? { logLines: batch } : {}),
    }).catch(() => { /* heartbeat is best-effort */ });
  };

  const heartbeatTimer = setInterval(() => {
    void sendHeartbeatNow();
  }, opts.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS);

  const onPageHide = () => {
    if (!active) return;
    active = false;
    try {
      void fetch(leaseFullUrl, {
        method: 'DELETE',
        credentials: 'same-origin',
        keepalive: true,
      });
    } catch { /* ignore */ }
  };

  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (!active || (phase !== 'writing' && phase !== 'verifying' && phase !== 'committing')) return;
    event.preventDefault();
    event.returnValue = '';
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onBeforeUnload);
  }

  const cleanup = () => {
    clearInterval(heartbeatTimer);
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
    }
  };

  const markCompleted = () => {
    active = false;
    cleanup();
  };

  const release = async (reason?: { error?: string }) => {
    if (!active) return;
    active = false;
    cleanup();
    const body: Record<string, unknown> = { log: logs.slice(-MAX_CLIENT_LOG_LINES) };
    if (reason?.error) body.error = reason.error;
    await api('DELETE', leaseFullUrl, body).catch(() => {});
  };

  return {
    setPhase,
    pushLog,
    getLogs: () => logs.slice(-MAX_CLIENT_LOG_LINES),
    sendHeartbeatNow,
    release,
    markCompleted,
  };
}

/**
 * Pulls residents (`FULLHTTP.BIN`) or activity (`rcv_out.bin`) over Web Serial and commits it to the server.
 */
export async function runWebSerialPull(
  phone: string,
  what: 'residents' | 'transactions',
  opts: LocalSyncOptions,
): Promise<LocalSyncCompleteReply> {
  opts.onPhase?.('connecting');
  opts.onProgress?.(null);
  opts.onLog?.('Requesting local sync lease from server…');
  const begin = await api<LocalSyncBeginReply>('POST', gateUrl(phone, '/local-sync/begin'), { what });
  const masterCode = begin.masterCode ?? ''; // local variable only — never persisted
  const lease = attachLeaseLifecycle(phone, begin.leaseId, opts);
  const leasePath = `/local-sync/${encodeURIComponent(begin.leaseId)}`;

  try {
    lease.setPhase('connecting');
    lease.pushLog(`Opening serial port (${opts.baudRate} baud, flow: ${opts.flowControl})…`);
    const session = await openWebSerialSession(opts.port, {
      baudRate: opts.baudRate,
      flowControl: opts.flowControl,
      signal: opts.signal,
    });

    let bytes: Uint8Array;
    try {
      lease.setPhase('reading');
      const streamOpts = {
        masterCode,
        signal: opts.signal,
        timing: opts.timing,
        onStatus: (line: string) => lease.pushLog(line),
        onProgress: (pct: number) => opts.onProgress?.(pct),
      };
      bytes = what === 'residents'
        ? await pullResidentsImage(session.connect, streamOpts)
        : await pullTransactionsImage(session.connect, streamOpts);
    } finally {
      await session.closeSession();
    }

    lease.setPhase('committing');
    lease.pushLog('Uploading pulled data to server…');
    const payload = what === 'residents'
      ? { imageB64: bytesToBase64(bytes), log: lease.getLogs() }
      : { rcvOutB64: bytesToBase64(bytes), log: lease.getLogs() };
    const reply = await api<LocalSyncCompleteReply>('POST', gateUrl(phone, `${leasePath}/complete`), payload);
    lease.markCompleted();
    opts.onProgress?.(100);
    return reply;
  } catch (err) {
    const cancelledBeforeWrite = Boolean(opts.signal?.aborted);
    await lease.release(cancelledBeforeWrite ? undefined : { error: errorText(err) });
    throw err;
  }
}

/**
 * Sends the working copy (`FULLHTTP.BIN`) to the board over Web Serial, immediately runs a check pull
 * on the same open port, and commits the verified pull to the server.
 */
export async function runWebSerialSend(
  phone: string,
  opts: WebSerialSendOptions,
): Promise<LocalSyncCompleteReply> {
  opts.onPhase?.('connecting');
  opts.onProgress?.(null);
  opts.onLog?.('Preparing working copy and requesting local sync lease…');
  const begin = await api<LocalSyncBeginReply>('POST', gateUrl(phone, '/local-sync/begin'), { what: 'send' });
  if (!begin.sendImageB64) {
    await api('DELETE', gateUrl(phone, `/local-sync/${encodeURIComponent(begin.leaseId)}`), { error: 'Server did not return send image.' }).catch(() => {});
    throw new Error('Server did not return a board image to send.');
  }

  const masterCode = begin.masterCode ?? ''; // local variable only — never persisted
  const sendImage = base64ToBytes(begin.sendImageB64);
  const lease = attachLeaseLifecycle(phone, begin.leaseId, opts);
  const leasePath = `/local-sync/${encodeURIComponent(begin.leaseId)}`;
  let startedWriting = false;

  try {
    const actualBlocks = formatChangedBlocks(begin.changedBlocks);
    lease.pushLog(
      actualBlocks.count > 0
        ? `Prepared send: ${actualBlocks.count} changed block(s) (${actualBlocks.detail})`
        : 'No changed blocks to write',
    );
    if (opts.expectedChangedBlocks !== undefined) {
      const expectedBlocks = formatChangedBlocks(opts.expectedChangedBlocks);
      if (expectedBlocks.canonical !== actualBlocks.canonical) {
        lease.pushLog('Note: working copy changed since preview; writing current server diff.');
      }
    }

    lease.setPhase('connecting');
    lease.pushLog(`Opening serial port (${opts.baudRate} baud, flow: ${opts.flowControl})…`);
    const session = await openWebSerialSession(opts.port, {
      baudRate: opts.baudRate,
      flowControl: opts.flowControl,
      signal: opts.signal,
    });

    let sendResult: { outcome: 'sent' | 'resumed'; firmware: number };
    let verifiedImage: Uint8Array;
    try {
      lease.setPhase('writing');
      startedWriting = true;
      await lease.sendHeartbeatNow('Writing full board image to gate…');
      sendResult = await sendResidentsImage(session.connect, sendImage, {
        masterCode,
        signal: opts.signal,
        timing: opts.timing,
        onStatus: (line) => lease.pushLog(line),
        onProgress: (pct) => opts.onProgress?.(Math.round(pct * 0.7)),
      });

      lease.setPhase('verifying');
      lease.pushLog('Send complete. Pulling board image to verify…');
      await lease.sendHeartbeatNow('Pulling board image to verify send…');
      verifiedImage = await pullResidentsImage(session.connect, {
        masterCode,
        signal: opts.signal,
        timing: opts.timing,
        onStatus: (line) => lease.pushLog(line),
        onProgress: (pct) => opts.onProgress?.(70 + Math.round(pct * 0.3)),
      });
    } finally {
      await session.closeSession();
    }

    lease.setPhase('committing');
    lease.pushLog('Verifying and committing on server…');
    let reply: LocalSyncCompleteReply;
    try {
      reply = await api<LocalSyncCompleteReply>('POST', gateUrl(phone, `${leasePath}/complete`), {
        sendOutcome: sendResult.outcome,
        verifiedImageB64: bytesToBase64(verifiedImage),
        firmware: sendResult.firmware,
        log: lease.getLogs(),
      });
    } catch (err) {
      const status = err instanceof ApiError ? err.status : (err as { status?: number } | null)?.status;
      if (status === 409) {
        lease.markCompleted();
        throw err;
      }
      throw new Error(
        'The gate image was written and verified on the board, but the server could not record completion (it may have restarted). Pull residents once the server is back to re-sync the working copy.',
      );
    }
    lease.markCompleted();
    opts.onProgress?.(100);
    return reply;
  } catch (err) {
    const cancelledBeforeWrite = Boolean(opts.signal?.aborted) && !startedWriting;
    await lease.release(cancelledBeforeWrite ? undefined : { error: errorText(err) });
    throw err;
  }
}

export interface WebSerialAddGateOptions extends LocalSyncOptions {
  phoneNumber?: string;
  masterCode: string;
  gateConfig: Record<string, string>;
}

/**
 * Adds a new Local RS-232 gate by pulling its initial board image over Web Serial and posting it to `POST /api/gates/local-serial`.
 */
export async function runWebSerialAddGate(
  opts: WebSerialAddGateOptions,
): Promise<{ ok: true; phoneNumber: string; added: true }> {
  const masterCode = opts.masterCode.trim();
  const phoneNumber = opts.phoneNumber?.trim();
  opts.onPhase?.('connecting');
  opts.onProgress?.(null);
  opts.onLog?.(`Opening serial port (${opts.baudRate} baud, flow: ${opts.flowControl})…`);

  const session = await openWebSerialSession(opts.port, {
    baudRate: opts.baudRate,
    flowControl: opts.flowControl,
    signal: opts.signal,
  });

  let image: Uint8Array;
  try {
    opts.onPhase?.('reading');
    image = await pullResidentsImage(session.connect, {
      masterCode,
      signal: opts.signal,
      timing: opts.timing,
      onStatus: opts.onLog,
      onProgress: opts.onProgress,
    });
  } finally {
    await session.closeSession();
  }

  opts.onPhase?.('committing');
  opts.onLog?.('Registering gate on server…');
  const reply = await api<{ ok: true; phoneNumber: string; added: true }>('POST', '/api/gates/local-serial', {
    ...(phoneNumber ? { phoneNumber } : {}),
    masterCode,
    serialBaud: opts.baudRate,
    gateConfig: opts.gateConfig,
    initialImageB64: bytesToBase64(image),
  });
  opts.onProgress?.(100);
  return reply;
}

export interface WebSerialLoginVerifyOptions extends LocalSyncOptions {
  masterCode: string;
}

/**
 * Verifies a new master code (or switches a gate to `local_serial` with a fresh pull) over Web Serial
 * and commits it via `POST /api/gates/:phone/login/local-serial`.
 */
export async function runWebSerialLoginVerify(
  phone: string,
  opts: WebSerialLoginVerifyOptions,
): Promise<GateLogin & { changed: boolean; checking: boolean }> {
  const masterCode = opts.masterCode.trim();
  opts.onPhase?.('connecting');
  opts.onProgress?.(null);
  opts.onLog?.(`Opening serial port (${opts.baudRate} baud, flow: ${opts.flowControl})…`);

  const session = await openWebSerialSession(opts.port, {
    baudRate: opts.baudRate,
    flowControl: opts.flowControl,
    signal: opts.signal,
  });

  let image: Uint8Array;
  try {
    opts.onPhase?.('reading');
    image = await pullResidentsImage(session.connect, {
      masterCode,
      signal: opts.signal,
      timing: opts.timing,
      onStatus: opts.onLog,
      onProgress: opts.onProgress,
    });
  } finally {
    await session.closeSession();
  }

  opts.onPhase?.('committing');
  opts.onLog?.('Saving verified connection on server…');
  const reply = await api<GateLogin & { changed: boolean; checking: boolean }>(
    'POST',
    gateUrl(phone, '/login/local-serial'),
    {
      masterCode,
      serialBaud: opts.baudRate,
      verifiedImageB64: bytesToBase64(image),
    },
  );
  opts.onProgress?.(100);
  return reply;
}

/**
 * Reads all 19 relay states over Web Serial using the Series-30 `'K'` command.
 */
export async function runWebSerialRelaysRead(opts: LocalSyncOptions): Promise<string> {
  opts.onPhase?.('connecting');
  opts.onLog?.(`Reading relay states (${opts.baudRate} baud, flow: ${opts.flowControl})…`);
  const session = await openWebSerialSession(opts.port, {
    baudRate: opts.baudRate,
    flowControl: opts.flowControl,
    signal: opts.signal,
  });
  try {
    opts.onPhase?.('reading');
    const codes = await getRelayCodes(session.connect, {
      timing: opts.timing,
      signal: opts.signal,
      onStatus: opts.onLog,
    });
    opts.onLog?.('Read 19 relay states.');
    return codes;
  } finally {
    await session.closeSession();
  }
}

/**
 * Pre-authorizes a relay toggle with the server (`POST /local-sync/begin { what: 'relays' }`),
 * reads fresh `'K'` states on the open port, toggles the target relay (`'M'`/`'P'`/`'R'`/`'T'`),
 * immediately re-reads `'K'` on the same port, and reports the event via `POST /local-sync/relay-event`.
 */
export async function runWebSerialRelaysSet(
  phone: string,
  relay: number,
  on: boolean,
  opts: LocalSyncOptions,
): Promise<{ codes: string; command: string }> {
  opts.onPhase?.('connecting');
  opts.onLog?.(`Authorizing relay ${relay} change with server…`);
  const begin = await api<LocalSyncBeginReply>('POST', gateUrl(phone, '/local-sync/begin'), { what: 'relays' });
  const leasePath = `/local-sync/${encodeURIComponent(begin.leaseId)}`;

  let command = '';
  let afterCodes = '';
  let toggled = false;
  try {
    opts.onLog?.(`Opening serial port (${opts.baudRate} baud, flow: ${opts.flowControl})…`);
    const session = await openWebSerialSession(opts.port, {
      baudRate: opts.baudRate,
      flowControl: opts.flowControl,
      signal: opts.signal,
    });
    try {
      opts.onPhase?.('reading');
      const freshCodes = await getRelayCodes(session.connect, {
        timing: opts.timing,
        signal: opts.signal,
        onStatus: opts.onLog,
      });
      const desired = freshCodes.slice(0, relay) + (on ? '1' : '0') + freshCodes.slice(relay + 1);

      opts.onPhase?.('writing');
      opts.onLog?.(`${on ? 'Holding open' : 'Releasing'} relay ${relay}…`);
      const res = await setRelayCodes(session.connect, freshCodes, desired, {
        timing: opts.timing,
        signal: opts.signal,
        onStatus: opts.onLog,
      });
      toggled = true;
      command = res.command;

      opts.onPhase?.('reading');
      afterCodes = await getRelayCodes(session.connect, {
        timing: opts.timing,
        signal: opts.signal,
        onStatus: opts.onLog,
      });
    } finally {
      await session.closeSession();
    }
  } catch (err) {
    const cancelled = Boolean(opts.signal?.aborted) && !toggled;
    await api('DELETE', gateUrl(phone, leasePath), cancelled ? {} : { error: errorText(err) }).catch(() => {});
    throw err;
  }

  opts.onPhase?.('committing');
  try {
    await api('POST', gateUrl(phone, '/local-sync/relay-event'), {
      leaseId: begin.leaseId,
      relay,
      on,
      command,
      codes: afterCodes,
    });
  } catch (err) {
    await api('DELETE', gateUrl(phone, leasePath), { error: errorText(err) }).catch(() => {});
    throw new Error(`Relay changed on the gate, but could not be recorded on the server: ${errorText(err)}`);
  }
  opts.onLog?.(`Relay ${relay} ${on ? 'held open' : 'released'} (cmd ${command}).`);
  return { codes: afterCodes, command };
}
