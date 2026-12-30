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
import { api, ApiError, errorText, gateUrl, lsGet, lsSet, TRANSFER_TIMEOUT_MS } from '../api.ts';
import { base64ToBytes, bytesToBase64 } from '../lib/shared.ts';
import type {
  BoardInfo,
  BoardModel,
  BoardRevision,
  GateLogin,
  MemPlus,
  SystemFamily,
} from '../types.ts';
import {
  pullResidents1812,
  pullTransactions1812,
  sendResidents1812,
  type Series1812Timing,
} from '@rouing/doorking-protocol/series1812';
import {
  getRelayCodes,
  pullResidentsImage,
  pullTransactionsImage,
  sendResidentsImage,
  Series30Error,
  setRelayCodes,
  type Series30Timing,
} from '@rouing/doorking-protocol/series30';
import {
  openWebSerialSession,
  type SerialBaudRate,
  type SerialFlowControl,
  type WebSerialSession,
} from './web-serial-stream.ts';

const HEARTBEAT_INTERVAL_MS = 25_000;
const RELAY_RECOVERY_DEADLINE_MS = 2_000;
const RELAY_RECOVERY_CLOSE_CAP_MS = 1_250;
const MAX_CLIENT_LOG_LINES = 200;
const MAX_HEARTBEAT_LOG_LINES = 50;

export class LocalRelayUnconfirmedError extends Error {
  readonly codes?: string;
  constructor(message: string, codes?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'LocalRelayUnconfirmedError';
    if (codes !== undefined) this.codes = codes;
  }
}

export type LocalSyncPhase = 'connecting' | 'reading' | 'writing' | 'verifying' | 'committing';
export type ChangedBlocksSummary = Record<string, number[]> | number[];

export interface WebSerialPrefs {
  baudRate: SerialBaudRate;
  flowControl: SerialFlowControl;
}

export function isSendVerificationMismatch(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && err.body.code === 'VERIFICATION_MISMATCH';
}

export interface LocalSyncBeginReply {
  leaseId: string;
  what: 'residents' | 'transactions' | 'send' | 'relays';
  systemFamily?: SystemFamily;
  imageSizeBytes?: number;
  expiresAt: string;
  masterCode?: string;
  serialBaud: number;
  sendImageB64?: string;
  changedBlocks?: ChangedBlocksSummary;
  residentCounts?: number[];
  expectedStamps?: { stamp1: number; stamp2: number } | null;
  firmwareRange?: [number, number];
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
  timing1812?: Partial<Series1812Timing>;
  heartbeatIntervalMs?: number;
  onLog?: (line: string) => void;
  onPhase?: (phase: LocalSyncPhase) => void;
  onProgress?: (percent: number | null) => void;
}

export interface WebSerialSendOptions extends LocalSyncOptions {
  expectedChangedBlocks?: ChangedBlocksSummary;
  forceOverwrite?: boolean;
}

const prefsKey = (phone: string) => `dk.webSerial.${phone}`;

/** Loads persisted per-gate Web Serial baud rate and flow control preferences from localStorage. */
export function loadWebSerialPrefs(
  phone: string,
  fallbackBaud?: number,
  systemFamily?: SystemFamily,
): WebSerialPrefs {
  const defaultBaud: SerialBaudRate = fallbackBaud === 9600 ? 9600 : 19200;
  const defaultFlow: SerialFlowControl = systemFamily === 'series1812' ? 'none' : 'hardware';
  const saved = lsGet<Partial<WebSerialPrefs> | null>(prefsKey(phone), null);
  const baudRate: SerialBaudRate =
    saved?.baudRate === 9600 || saved?.baudRate === 19200 ? saved.baudRate : defaultBaud;
  const flowControl: SerialFlowControl =
    saved?.flowControl === 'none' || saved?.flowControl === 'hardware'
      ? saved.flowControl
      : defaultFlow;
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
  release: (reason?: { error?: string; errorCode?: string }) => Promise<void>;
  markCompleted: () => void;
}

function sanitizeLogLine(line: string): string {
  let out = '';
  for (const ch of String(line)) {
    const code = ch.charCodeAt(0);
    out += code <= 0x1f || code === 0x7f ? ' ' : ch;
  }
  return out.trim().slice(0, 200);
}

function formatChangedBlocks(blocks: ChangedBlocksSummary | undefined): {
  count: number;
  detail: string;
  canonical: string;
} {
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
    }).catch(() => {
      /* heartbeat is best-effort */
    });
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
    } catch {
      /* ignore */
    }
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

  const release = async (reason?: { error?: string; errorCode?: string }) => {
    if (!active) return;
    active = false;
    cleanup();
    const body: Record<string, unknown> = { log: logs.slice(-MAX_CLIENT_LOG_LINES) };
    if (reason?.error) body.error = reason.error;
    if (reason?.errorCode) body.errorCode = reason.errorCode;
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
  const begin = await api<LocalSyncBeginReply>('POST', gateUrl(phone, '/local-sync/begin'), {
    what,
  });
  const is1812 = begin.systemFamily === 'series1812';
  const { flowControl } = opts;
  const masterCode = begin.masterCode ?? ''; // local variable only — never persisted
  const lease = attachLeaseLifecycle(phone, begin.leaseId, opts);
  const leasePath = `/local-sync/${encodeURIComponent(begin.leaseId)}`;

  try {
    lease.setPhase('connecting');
    lease.pushLog(`Opening serial port (${opts.baudRate} baud, flow: ${flowControl})…`);
    const session = await openWebSerialSession(opts.port, {
      baudRate: opts.baudRate,
      flowControl,
      signal: opts.signal,
    });

    let bytes: Uint8Array;
    let boardInfo: BoardInfo | undefined;
    try {
      lease.setPhase('reading');
      if (is1812) {
        const streamOpts = {
          masterCode,
          mode: 'serial' as const,
          signal: opts.signal,
          timing: opts.timing1812,
          onStatus: (line: string) => lease.pushLog(line),
          onProgress: (pct: number) => opts.onProgress?.(pct),
        };
        const res =
          what === 'residents'
            ? await pullResidents1812(session.connect, streamOpts)
            : await pullTransactions1812(session.connect, streamOpts);
        bytes = res.data;
        boardInfo = res.boardInfo;
      } else {
        const streamOpts = {
          masterCode,
          signal: opts.signal,
          timing: opts.timing,
          firmwareRange: begin.firmwareRange,
          onStatus: (line: string) => lease.pushLog(line),
          onProgress: (pct: number) => opts.onProgress?.(pct),
        };
        bytes =
          what === 'residents'
            ? await pullResidentsImage(session.connect, streamOpts)
            : await pullTransactionsImage(session.connect, streamOpts);
      }
    } finally {
      await session.closeSession();
    }

    lease.setPhase('committing');
    lease.pushLog('Uploading pulled data to server…');
    const payload: Record<string, unknown> =
      what === 'residents'
        ? { imageB64: bytesToBase64(bytes), log: lease.getLogs() }
        : { rcvOutB64: bytesToBase64(bytes), log: lease.getLogs() };
    if (boardInfo) payload.boardInfo = boardInfo;
    const reply = await api<LocalSyncCompleteReply>(
      'POST',
      gateUrl(phone, `${leasePath}/complete`),
      payload,
      { timeoutMs: TRANSFER_TIMEOUT_MS },
    );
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
  const beginBody = opts.forceOverwrite ? { what: 'send', forceOverwrite: true } : { what: 'send' };
  const begin = await api<LocalSyncBeginReply>(
    'POST',
    gateUrl(phone, '/local-sync/begin'),
    beginBody,
    { timeoutMs: TRANSFER_TIMEOUT_MS },
  );
  if (!begin.sendImageB64) {
    await api('DELETE', gateUrl(phone, `/local-sync/${encodeURIComponent(begin.leaseId)}`), {
      error: 'Server did not return send image.',
    }).catch(() => {});
    throw new Error('Server did not return a board image to send.');
  }

  const is1812 = begin.systemFamily === 'series1812';
  const { flowControl } = opts;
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
    lease.pushLog(`Opening serial port (${opts.baudRate} baud, flow: ${flowControl})…`);
    const session = await openWebSerialSession(opts.port, {
      baudRate: opts.baudRate,
      flowControl,
      signal: opts.signal,
    });

    let sendOutcome: 'sent' | 'resumed';
    let sendFirmware: number | undefined;
    let verifiedImage: Uint8Array;
    let boardInfo: BoardInfo | undefined;
    try {
      lease.setPhase('writing');
      startedWriting = true;
      await lease.sendHeartbeatNow('Writing full board image to gate…');
      if (is1812) {
        const sendResult = await sendResidents1812(session.connect, sendImage, {
          masterCode,
          mode: 'serial',
          signal: opts.signal,
          timing: opts.timing1812,
          onStatus: (line) => lease.pushLog(line),
          onProgress: (pct) => opts.onProgress?.(Math.round(pct * 0.7)),
        });
        sendOutcome = sendResult.outcome;
        boardInfo = sendResult.boardInfo;

        lease.setPhase('verifying');
        lease.pushLog('Send complete. Pulling board image to verify…');
        await lease.sendHeartbeatNow('Pulling board image to verify send…');
        const verifiedPull = await pullResidents1812(session.connect, {
          masterCode,
          mode: 'serial',
          signal: opts.signal,
          timing: opts.timing1812,
          onStatus: (line) => lease.pushLog(line),
          onProgress: (pct) => opts.onProgress?.(70 + Math.round(pct * 0.3)),
        });
        verifiedImage = verifiedPull.data;
        boardInfo = verifiedPull.boardInfo;
      } else {
        const sendResult = await sendResidentsImage(session.connect, sendImage, {
          masterCode,
          signal: opts.signal,
          timing: opts.timing,
          firmwareRange: begin.firmwareRange,
          expectedStamps: begin.expectedStamps,
          onStatus: (line) => lease.pushLog(line),
          onProgress: (pct) => opts.onProgress?.(Math.round(pct * 0.7)),
        });
        sendOutcome = sendResult.outcome;
        sendFirmware = sendResult.firmware;

        lease.setPhase('verifying');
        lease.pushLog('Send complete. Pulling board image to verify…');
        await lease.sendHeartbeatNow('Pulling board image to verify send…');
        verifiedImage = await pullResidentsImage(session.connect, {
          masterCode,
          signal: opts.signal,
          timing: opts.timing,
          firmwareRange: begin.firmwareRange,
          onStatus: (line) => lease.pushLog(line),
          onProgress: (pct) => opts.onProgress?.(70 + Math.round(pct * 0.3)),
        });
      }
    } finally {
      await session.closeSession();
    }

    lease.setPhase('committing');
    lease.pushLog('Verifying and committing on server…');
    const completePayload: Record<string, unknown> = {
      sendOutcome,
      verifiedImageB64: bytesToBase64(verifiedImage),
      log: lease.getLogs(),
    };
    if (sendFirmware !== undefined) completePayload.firmware = sendFirmware;
    if (boardInfo) completePayload.boardInfo = boardInfo;
    let reply: LocalSyncCompleteReply;
    try {
      reply = await api<LocalSyncCompleteReply>(
        'POST',
        gateUrl(phone, `${leasePath}/complete`),
        completePayload,
        { timeoutMs: TRANSFER_TIMEOUT_MS },
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        lease.markCompleted();
        throw err;
      }
      throw new Error(
        `The gate image was written and verified on the board, but the server could not record completion: ${errorText(err)}. Pull residents once the server is back to re-sync the working copy.`,
        { cause: err },
      );
    }
    lease.markCompleted();
    opts.onProgress?.(100);
    return reply;
  } catch (err) {
    const cancelledBeforeWrite = Boolean(opts.signal?.aborted) && !startedWriting;
    const errorCode =
      err instanceof Series30Error && err.code === 'BOARD_CHANGED_OUT_OF_BAND'
        ? err.code
        : undefined;
    await lease.release(
      cancelledBeforeWrite
        ? undefined
        : { error: errorText(err), ...(errorCode ? { errorCode } : {}) },
    );
    throw err;
  }
}

export interface WebSerialAddGateOptions extends LocalSyncOptions {
  phoneNumber?: string;
  masterCode: string;
  systemFamily: SystemFamily;
  boardModel?: BoardModel | null;
  boardRevision?: BoardRevision | null;
  memPlus?: MemPlus | null;
  firmwareRange?: readonly [number, number] | null;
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
  const is1812 = opts.systemFamily === 'series1812';
  const { flowControl } = opts;
  opts.onPhase?.('connecting');
  opts.onProgress?.(null);
  opts.onLog?.(`Opening serial port (${opts.baudRate} baud, flow: ${flowControl})…`);

  const session = await openWebSerialSession(opts.port, {
    baudRate: opts.baudRate,
    flowControl,
    signal: opts.signal,
  });

  let image: Uint8Array;
  let boardInfo: BoardInfo | undefined;
  try {
    opts.onPhase?.('reading');
    if (is1812) {
      const res = await pullResidents1812(session.connect, {
        masterCode,
        mode: 'serial',
        signal: opts.signal,
        timing: opts.timing1812,
        onStatus: opts.onLog,
        onProgress: opts.onProgress ? (pct) => opts.onProgress?.(pct) : undefined,
      });
      image = res.data;
      boardInfo = res.boardInfo;
    } else {
      image = await pullResidentsImage(session.connect, {
        masterCode,
        signal: opts.signal,
        timing: opts.timing,
        firmwareRange: opts.firmwareRange ?? undefined,
        onStatus: opts.onLog,
        onProgress: opts.onProgress,
      });
    }
  } finally {
    await session.closeSession();
  }

  if (opts.signal?.aborted) throw new Error('Operation cancelled');
  opts.onPhase?.('committing');
  opts.onLog?.('Registering gate on server…');
  const body: Record<string, unknown> = {
    ...(phoneNumber ? { phoneNumber } : {}),
    masterCode,
    systemFamily: opts.systemFamily,
    serialBaud: opts.baudRate,
    gateConfig: opts.gateConfig,
    initialImageB64: bytesToBase64(image),
  };
  if (opts.boardModel) body.boardModel = opts.boardModel;
  if (opts.boardRevision) body.boardRevision = opts.boardRevision;
  if (opts.memPlus) body.memPlus = opts.memPlus;
  if (boardInfo) body.boardInfo = boardInfo;
  const reply = await api<{ ok: true; phoneNumber: string; added: true }>(
    'POST',
    '/api/gates/local-serial',
    body,
    { timeoutMs: TRANSFER_TIMEOUT_MS },
  );
  opts.onProgress?.(100);
  return reply;
}

export interface WebSerialLoginVerifyOptions extends LocalSyncOptions {
  masterCode: string;
  systemFamily?: SystemFamily;
  firmwareRange?: readonly [number, number] | null;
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
  const is1812 = opts.systemFamily === 'series1812';
  const { flowControl } = opts;
  opts.onPhase?.('connecting');
  opts.onProgress?.(null);
  opts.onLog?.(`Opening serial port (${opts.baudRate} baud, flow: ${flowControl})…`);

  const session = await openWebSerialSession(opts.port, {
    baudRate: opts.baudRate,
    flowControl,
    signal: opts.signal,
  });

  let image: Uint8Array;
  let boardInfo: BoardInfo | undefined;
  try {
    opts.onPhase?.('reading');
    if (is1812) {
      const res = await pullResidents1812(session.connect, {
        masterCode,
        mode: 'serial',
        signal: opts.signal,
        timing: opts.timing1812,
        onStatus: opts.onLog,
        onProgress: opts.onProgress,
      });
      image = res.data;
      boardInfo = res.boardInfo;
    } else {
      image = await pullResidentsImage(session.connect, {
        masterCode,
        signal: opts.signal,
        timing: opts.timing,
        firmwareRange: opts.firmwareRange ?? undefined,
        onStatus: opts.onLog,
        onProgress: opts.onProgress,
      });
    }
  } finally {
    await session.closeSession();
  }

  if (opts.signal?.aborted) throw new Error('Operation cancelled');
  opts.onPhase?.('committing');
  opts.onLog?.('Saving verified connection on server…');
  const body: Record<string, unknown> = {
    masterCode,
    serialBaud: opts.baudRate,
    verifiedImageB64: bytesToBase64(image),
  };
  if (boardInfo) body.boardInfo = boardInfo;
  const reply = await api<GateLogin & { changed: boolean; checking: boolean }>(
    'POST',
    gateUrl(phone, '/login/local-serial'),
    body,
    { timeoutMs: TRANSFER_TIMEOUT_MS },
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

async function recoverRelayCodes(opts: LocalSyncOptions): Promise<string | undefined> {
  const recoveryAbort = new AbortController();
  const deadline = Date.now() + RELAY_RECOVERY_DEADLINE_MS;
  const abortTimer = setTimeout(() => recoveryAbort.abort(), RELAY_RECOVERY_DEADLINE_MS);
  const relayPreFlushMs = Math.min(opts.timing?.relayPreFlushMs ?? 250, 250);

  const readOnce = (session: WebSerialSession) => {
    const remainingMs = Math.max(1, deadline - Date.now());
    return getRelayCodes(session.connect, {
      timing: {
        ...opts.timing,
        relayPreFlushMs,
        relayResponseMs: Math.min(opts.timing?.relayResponseMs ?? remainingMs, remainingMs),
      },
      signal: recoveryAbort.signal,
      onStatus: opts.onLog,
    });
  };

  const runRecovery = (async (): Promise<string | undefined> => {
    let session: WebSerialSession | undefined;
    let codes: string | undefined;
    try {
      session = await openWebSerialSession(opts.port, {
        baudRate: opts.baudRate,
        flowControl: opts.flowControl,
        signal: recoveryAbort.signal,
        writeTimeoutMs: 500,
        softCloseDelayMs: 0,
      });
      const codes1 = await readOnce(session);
      const codes2 = await readOnce(session);
      codes = codes1 === codes2 ? codes2 : undefined;
    } catch {
      codes = undefined;
    } finally {
      if (session) {
        await session.closeSession();
        if (session.closeFailed) codes = undefined;
      }
    }
    return recoveryAbort.signal.aborted ? undefined : codes;
  })();

  let outerTimer: ReturnType<typeof setTimeout> | undefined;
  const hardCap = new Promise<undefined>((resolve) => {
    outerTimer = setTimeout(() => {
      recoveryAbort.abort();
      resolve(undefined);
    }, RELAY_RECOVERY_DEADLINE_MS + RELAY_RECOVERY_CLOSE_CAP_MS);
  });

  try {
    return await Promise.race([runRecovery, hardCap]);
  } finally {
    clearTimeout(abortTimer);
    clearTimeout(outerTimer);
    recoveryAbort.abort();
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
  let phase: LocalSyncPhase = 'connecting';
  const setPhase = (next: LocalSyncPhase) => {
    phase = next;
    opts.onPhase?.(next);
  };
  setPhase('connecting');
  opts.onLog?.(`Authorizing relay ${relay} change with server…`);
  const begin = await api<LocalSyncBeginReply>('POST', gateUrl(phone, '/local-sync/begin'), {
    what: 'relays',
  });
  const leasePath = `/local-sync/${encodeURIComponent(begin.leaseId)}`;
  // Keep lease alive through recovery and final POST/DELETE without inheriting attachLeaseLifecycle's empty pagehide DELETE.
  const heartbeatTimer = setInterval(() => {
    const heartbeatPhase = phase === 'committing' ? 'verifying' : phase;
    void api('POST', gateUrl(phone, `${leasePath}/heartbeat`), { phase: heartbeatPhase }).catch(
      () => {
        /* heartbeat is best-effort */
      },
    );
  }, opts.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS);

  const sendUnconfirmedDelete = (error: string, codes?: string) =>
    api('DELETE', gateUrl(phone, leasePath), {
      error,
      errorCode: 'LOCAL_RELAY_UNCONFIRMED',
      relay,
      on,
      ...(codes ? { codes } : {}),
    }).catch(() => {});

  try {
    let command: string;
    let afterCodes: string;
    let dispatched = false;
    let writeFailed = false;
    try {
      opts.onLog?.(`Opening serial port (${opts.baudRate} baud, flow: ${opts.flowControl})…`);
      const session = await openWebSerialSession(opts.port, {
        baudRate: opts.baudRate,
        flowControl: opts.flowControl,
        signal: opts.signal,
      });
      try {
        setPhase('reading');
        const freshCodes = await getRelayCodes(session.connect, {
          timing: opts.timing,
          signal: opts.signal,
          onStatus: opts.onLog,
        });
        const desired = freshCodes.slice(0, relay) + (on ? '1' : '0') + freshCodes.slice(relay + 1);

        setPhase('writing');
        opts.onLog?.(`${on ? 'Holding open' : 'Releasing'} relay ${relay}…`);
        const res = await setRelayCodes(session.connect, freshCodes, desired, {
          timing: opts.timing,
          signal: opts.signal,
          onStatus: opts.onLog,
          onDispatched: () => {
            dispatched = true;
          },
        });
        command = res.command;

        setPhase('reading');
        afterCodes = await getRelayCodes(session.connect, {
          timing: opts.timing,
          signal: opts.signal,
          onStatus: opts.onLog,
        });
      } finally {
        writeFailed = session.writeFailed;
        await session.closeSession();
      }
    } catch (err) {
      if (!dispatched) {
        const cancelled = Boolean(opts.signal?.aborted);
        await api(
          'DELETE',
          gateUrl(phone, leasePath),
          cancelled ? {} : { error: errorText(err) },
        ).catch(() => {});
        throw err;
      }

      setPhase('reading');
      const recoveredCodes = writeFailed ? undefined : await recoverRelayCodes(opts);
      const reason = opts.signal?.aborted ? 'was cancelled' : 'failed';
      const detail = errorText(err);
      await sendUnconfirmedDelete(detail, recoveredCodes);
      const message = recoveredCodes
        ? `Relay command was sent, then the operation ${reason}. Current relay states were re-read from the gate; verify the board state.`
        : `Relay command was sent, then the operation ${reason}. Could not confirm the final relay state; refresh relay status before toggling again.`;
      throw new LocalRelayUnconfirmedError(message, recoveredCodes, { cause: err });
    }

    setPhase('committing');
    try {
      await api('POST', gateUrl(phone, '/local-sync/relay-event'), {
        leaseId: begin.leaseId,
        relay,
        on,
        command,
        codes: afterCodes,
      });
    } catch (err) {
      const detail = errorText(err);
      await sendUnconfirmedDelete(detail, afterCodes);
      throw new LocalRelayUnconfirmedError(
        `Relay changed on the gate, but could not be recorded on the server: ${detail}`,
        afterCodes,
        { cause: err },
      );
    }
    opts.onLog?.(`Relay ${relay} ${on ? 'held open' : 'released'} (cmd ${command}).`);
    return { codes: afterCodes, command };
  } finally {
    clearInterval(heartbeatTimer);
  }
}
