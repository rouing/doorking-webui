import test from 'node:test';
import assert from 'node:assert/strict';
import { must } from './helpers.ts';

import {
  base64ToBytes,
  bytesToBase64,
  CONN_TYPE_HELP,
  CONN_TYPE_LABELS,
  connTypeOptions,
  isClientConnType,
  serverInitiated,
} from '../src/lib/shared.ts';
import { ApiError } from '../src/api.ts';
import { openBridgeSerialProvisioner } from '../src/bridge/web-serial-prov.ts';
import { normalizeGateCapabilities } from '@rouing/doorking-protocol/contracts';
import {
  isSendVerificationMismatch,
  LocalRelayUnconfirmedError,
  runWebSerialAddGate,
  runWebSerialLoginVerify,
  runWebSerialRelaysSet,
  runWebSerialSend,
} from '../src/serial/local-sync.ts';
import {
  getRelayCodes,
  packRelays,
  pullResidentsImage,
  pullTransactionsImage,
  S30,
  S30_IMAGE_SIZE,
  S30_TRANSACTIONS_SIZE,
  sendResidentsImage,
  Series30Error,
  setRelayCodes,
  type Series30Timing,
} from '@rouing/doorking-protocol/series30';
import { MAX_BUFFER_BYTES, openWebSerialSession } from '../src/serial/web-serial-stream.ts';

const FAST_TIMING: Partial<Series30Timing> = {
  preFlushMs: 5,
  handshakeMs: 5,
  commMs: 2,
  retryTimeoutMs: 100,
  idleTimeoutMs: 100,
  relayPreFlushMs: 5,
  relaySetDelayMs: 2,
  relayResponseMs: 100,
  sendWireMs: 20,
  abortDelayMs: 5,
  sessionRetries: 3,
};

interface MockSerialPortHandle {
  port: SerialPort;
  pushRx(chunk: Uint8Array): void;
  closeRx(): void;
  errorRx(err: Error): void;
  setStallWrites(stall: boolean): void;
  readonly written: Uint8Array[];
  readonly openCalls: SerialOptions[];
  readonly closeCalls: number;
  readonly signalCalls: SerialOutputSignals[];
}

function createMockSerialPort(
  onWrite?: (
    chunk: Uint8Array,
    api: { pushRx: (data: Uint8Array) => void },
  ) => void | Promise<void>,
  opts?: { onClose?: (closeCall: number) => void | Promise<void> },
): MockSerialPortHandle {
  const written: Uint8Array[] = [];
  const openCalls: SerialOptions[] = [];
  const signalCalls: SerialOutputSignals[] = [];
  let closeCalls = 0;
  let stallWrites = false;
  let rxController: ReadableStreamDefaultController<Uint8Array> | null = null;
  let readable: ReadableStream<Uint8Array> | null = null;
  let writable: WritableStream<Uint8Array> | null = null;

  const pushRx = (chunk: Uint8Array) => {
    if (rxController) rxController.enqueue(chunk.slice());
  };

  const events = new EventTarget();
  const port: SerialPort = {
    onconnect: null,
    ondisconnect: null,
    get readable() {
      return readable;
    },
    get writable() {
      return writable;
    },
    getInfo() {
      return { usbVendorId: 0x0403, usbProductId: 0x6001 };
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    open(options: SerialOptions) {
      openCalls.push(options);
      readable = new ReadableStream<Uint8Array>({
        start(controller) {
          rxController = controller;
        },
        cancel() {
          rxController = null;
        },
      });
      writable = new WritableStream<Uint8Array>({
        write(chunk) {
          if (stallWrites) {
            return new Promise<void>(() => {
              /* intentionally stalls until write timeout */
            });
          }
          const copy = chunk.slice();
          written.push(copy);
          return onWrite?.(copy, { pushRx });
        },
      });
      return Promise.resolve();
    },
    close() {
      closeCalls++;
      readable = null;
      writable = null;
      rxController = null;
      return Promise.resolve(opts?.onClose?.(closeCalls));
    },
    setSignals(signals?: SerialOutputSignals) {
      if (signals) signalCalls.push(signals);
      return Promise.resolve();
    },
    getSignals() {
      return Promise.resolve({
        dataCarrierDetect: false,
        clearToSend: true,
        ringIndicator: false,
        dataSetReady: true,
      });
    },
  };

  return {
    port,
    pushRx,
    closeRx() {
      rxController?.close();
    },
    errorRx(err: Error) {
      rxController?.error(err);
    },
    setStallWrites(stall: boolean) {
      stallWrites = stall;
    },
    written,
    openCalls,
    get closeCalls() {
      return closeCalls;
    },
    signalCalls,
  };
}

/**
 * Simulates a DoorKing Series-30 board over the mock SerialPort for protocol tests.
 */
function attachMockSeries30Board(opts: {
  masterCode?: string;
  boardByte?: number;
  firmware?: number;
  image?: Uint8Array;
  transactions?: Uint8Array;
  relayBytes?: Uint8Array;
  dropFinalXOnce?: boolean;
  stamp1?: number;
  stamp2?: number;
  noBoardInfo?: boolean;
  abortSendAt?: number | null;
  takesHeaderStamps?: boolean;
}) {
  const masterDigits = [...(opts.masterCode ?? '1234')].map((d) => d.charCodeAt(0) - 0x30);
  const boardByte = opts.boardByte ?? 0x55;
  const firmware = opts.firmware ?? 0x32;
  const boardImage = opts.image ?? new Uint8Array(S30_IMAGE_SIZE).fill(0x2a);
  const txImage = opts.transactions ?? new Uint8Array(S30_TRANSACTIONS_SIZE).fill(0x11);
  let relayBytes = (opts.relayBytes ?? packRelays('0'.repeat(19))).slice();
  let stamp1 = opts.stamp1 ?? 0;
  let stamp2 = opts.stamp2 ?? 0;
  let dropFinalXRemaining = opts.dropFinalXOnce ? 1 : 0;
  let abortSendAt = opts.abortSendAt ?? null;

  let mode: 'idle' | 'receiving_send' | 'expect_relay_bytes' = 'idle';
  let sendBuf = new Uint8Array(S30_IMAGE_SIZE);
  let sendGot = 0;
  let sawResumeH = false;
  let relayCmdSeen = '';

  const readU32le = (arr: Uint8Array, off: number) =>
    (must(arr[off]) |
      (must(arr[off + 1]) << 8) |
      (must(arr[off + 2]) << 16) |
      (must(arr[off + 3]) << 24)) >>>
    0;
  const writeU32le = (arr: Uint8Array, off: number, val: number) => {
    arr[off] = val & 0xff;
    arr[off + 1] = (val >>> 8) & 0xff;
    arr[off + 2] = (val >>> 16) & 0xff;
    arr[off + 3] = (val >>> 24) & 0xff;
  };

  let rxQueue = new Uint8Array(0);
  const appendBytes = (a: Uint8Array, b: Uint8Array) => {
    const out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
  };

  const mock = createMockSerialPort((chunk, { pushRx }) => {
    if (mode === 'receiving_send') {
      const prevGot = sendGot;
      const take = Math.min(chunk.length, S30_IMAGE_SIZE - sendGot);
      sendBuf.set(chunk.subarray(0, take), sendGot);
      sendGot += take;
      if (opts.takesHeaderStamps && prevGot < 0x1d && sendGot >= 0x1d) {
        stamp1 = readU32le(sendBuf, 0x15);
        stamp2 = readU32le(sendBuf, 0x19);
      }
      if (abortSendAt !== null && prevGot < abortSendAt && sendGot >= abortSendAt) {
        abortSendAt = null;
        mode = 'idle';
        pushRx(Uint8Array.of(S30.E));
        return;
      }
      if (sendGot === S30_IMAGE_SIZE) {
        stamp1 = readU32le(sendBuf, 0x15);
        stamp2 = readU32le(sendBuf, 0x19);
        mode = 'idle';
        if (dropFinalXRemaining > 0) {
          dropFinalXRemaining--;
          // Intentionally drop final 'X' so client times out and retries -> 'H' resume!
        } else {
          pushRx(Uint8Array.of(S30.X));
        }
      }
      return;
    }

    rxQueue = appendBytes(rxQueue, chunk);
    while (rxQueue.length > 0) {
      if (mode === 'expect_relay_bytes') {
        if (rxQueue.length < 3) return;
        relayBytes = rxQueue.slice(0, 3);
        rxQueue = rxQueue.subarray(3);
        mode = 'idle';
        pushRx(Uint8Array.of(S30.O));
        continue;
      }

      const cmd = rxQueue[0];
      if (cmd === S30.X) {
        rxQueue = rxQueue.subarray(1);
        pushRx(Uint8Array.of(S30.X));
      } else if (cmd === S30.G) {
        rxQueue = rxQueue.subarray(1);
        if (opts.noBoardInfo) {
          pushRx(Uint8Array.of(boardByte));
          continue;
        }
        const g = new Uint8Array(9);
        g[0] = boardByte;
        writeU32le(g, 1, stamp1);
        writeU32le(g, 5, stamp2);
        pushRx(g);
      } else if (cmd === S30.I) {
        if (rxQueue.length < 5) return;
        const sentDigits = rxQueue.subarray(1, 5);
        rxQueue = rxQueue.subarray(5);
        const ok = masterDigits.every((d, idx) => sentDigits[idx] === d);
        pushRx(Uint8Array.of(ok ? S30.X : S30.E));
      } else if (cmd === S30.A) {
        rxQueue = rxQueue.subarray(1);
        const cfg = new Uint8Array(12);
        cfg.set(
          opts.noBoardInfo || boardByte < 0x50 ? masterDigits : [S30.A, S30.A, S30.A, S30.A],
          0,
        );
        // memory end = 0xF80 + 3000 * 20 = 0xF9E0
        const memEnd = 0x0f80 + 3000 * 20;
        cfg[4] = (memEnd >>> 16) & 0xff;
        cfg[5] = (memEnd >>> 8) & 0xff;
        cfg[6] = memEnd & 0xff;
        cfg[11] = firmware;
        pushRx(cfg);
      } else if (cmd === S30.F) {
        if (rxQueue.length < 7) return;
        rxQueue = rxQueue.subarray(7);
        pushRx(Uint8Array.of(S30.X));
      } else if (cmd === S30.B) {
        rxQueue = rxQueue.subarray(1);
        // Push in 4 KB chunks to exercise multi-chunk reassembly
        for (let off = 0; off < boardImage.length; off += 4096) {
          pushRx(boardImage.subarray(off, Math.min(off + 4096, boardImage.length)));
        }
      } else if (cmd === S30.C) {
        rxQueue = rxQueue.subarray(1);
        for (let off = 0; off < txImage.length; off += 4096) {
          pushRx(txImage.subarray(off, Math.min(off + 4096, txImage.length)));
        }
      } else if (cmd === S30.D) {
        rxQueue = rxQueue.subarray(1);
        sendBuf = new Uint8Array(S30_IMAGE_SIZE);
        sendGot = 0;
        mode = 'receiving_send';
        if (rxQueue.length > 0) {
          const rest = rxQueue;
          rxQueue = new Uint8Array(0);
          const take = Math.min(rest.length, S30_IMAGE_SIZE);
          sendBuf.set(rest.subarray(0, take), 0);
          sendGot = take;
        }
        return;
      } else if (cmd === S30.H) {
        rxQueue = rxQueue.subarray(1);
        sawResumeH = true;
      } else if (cmd === S30.E) {
        rxQueue = rxQueue.subarray(1);
        mode = 'idle';
      } else if (cmd === S30.K) {
        rxQueue = rxQueue.subarray(1);
        pushRx(relayBytes);
      } else if (cmd === S30.M || cmd === S30.P || cmd === S30.R || cmd === S30.T) {
        rxQueue = rxQueue.subarray(1);
        relayCmdSeen = String.fromCharCode(cmd);
        mode = 'expect_relay_bytes';
      } else {
        rxQueue = rxQueue.subarray(1);
      }
    }
  });

  return {
    mock,
    getReceivedSend: () => sendBuf,
    getSawResumeH: () => sawResumeH,
    getRelayCmdSeen: () => relayCmdSeen,
  };
}

test('bytesToBase64 / base64ToBytes round-trip on 131,072-byte image and edge sizes', () => {
  for (const len of [0, 1, 2, 3, 8191, 8192, 8193, 65_536, S30_IMAGE_SIZE]) {
    const src = new Uint8Array(len);
    for (let i = 0; i < len; i++) src[i] = (i * 31 + 17) & 0xff;
    const b64 = bytesToBase64(src);
    const decoded = base64ToBytes(b64);
    assert.equal(decoded.length, len);
    assert.deepEqual(decoded, src);
  }
});

test('shared helpers: isClientConnType, serverInitiated, labels, connTypeOptions', () => {
  assert.equal(isClientConnType('local_serial'), true);
  assert.equal(isClientConnType('rs232'), false);
  assert.equal(isClientConnType('dks_cellular'), false);
  assert.equal(isClientConnType(undefined), false);

  assert.equal(serverInitiated({ connType: 'local_serial' }), false);
  assert.equal(
    serverInitiated({
      connType: 'dks_cellular',
      capabilities: normalizeGateCapabilities({
        liveRelays: true,
        fullImageSync: false,
        incrementalTransactions: true,
        serverInitiated: false,
      }),
    }),
    false,
  );
  assert.equal(
    serverInitiated({
      connType: 'dks_cellular',
      capabilities: normalizeGateCapabilities({
        liveRelays: true,
        fullImageSync: false,
        incrementalTransactions: true,
        serverInitiated: true,
      }),
    }),
    true,
  );
  assert.equal(
    serverInitiated({
      connType: 'local_serial',
      capabilities: normalizeGateCapabilities({ serverInitiated: true }),
    }),
    false,
  );
  assert.equal(serverInitiated({ connType: 'rs232' }), false);
  assert.equal(serverInitiated(null), false);

  assert.equal(CONN_TYPE_LABELS.local_serial, 'Local RS-232 (Web Serial)');
  assert.ok(CONN_TYPE_HELP.local_serial.length > 0);

  const allowed = ['dks_cellular', 'local_serial'] as const;
  const optsSupported = connTypeOptions(
    { networkEnabled: false, serialEnabled: false, allowedPorts: [], cloudWebEnabled: false },
    undefined,
    true,
    allowed,
  );
  assert.ok(optsSupported.includes('local_serial'));
  const optsUnsupported = connTypeOptions(
    { networkEnabled: false, serialEnabled: false, allowedPorts: [], cloudWebEnabled: false },
    undefined,
    false,
    allowed,
  );
  assert.ok(!optsUnsupported.includes('local_serial'));
  const optsPreserved = connTypeOptions(
    { networkEnabled: false, serialEnabled: false, allowedPorts: [], cloudWebEnabled: false },
    'local_serial',
    false,
    allowed,
  );
  assert.ok(optsPreserved.includes('local_serial'));
});

test('openWebSerialSession: partial reads, non-cancelling timeout, drain, soft-close reuse', async () => {
  const mock = createMockSerialPort();
  const session = await openWebSerialSession(mock.port, {
    baudRate: 19200,
    flowControl: 'hardware',
  });
  try {
    assert.equal(mock.openCalls.length, 1);
    assert.equal(must(mock.openCalls[0]).baudRate, 19200);
    assert.equal(must(mock.openCalls[0]).flowControl, 'hardware');
    assert.equal(mock.signalCalls.length, 1);
    assert.deepEqual(mock.signalCalls[0], { dataTerminalReady: true, requestToSend: true });

    const s1 = await session.connect();

    // Timeout must NOT cancel the underlying reader — subsequent bytes still arrive!
    const timedOut = await s1.read(4, 15);
    assert.equal(timedOut.length, 0);

    // Partial chunk arrives asynchronously while read() is waiting
    setTimeout(() => {
      mock.pushRx(Uint8Array.of(0x41, 0x42));
    }, 10);
    const first = await s1.read(10, 100);
    assert.deepEqual(first, Uint8Array.of(0x41, 0x42));

    // Zero-timeout read drains only buffered bytes immediately
    mock.pushRx(Uint8Array.of(0x43, 0x44, 0x45));
    await new Promise((r) => setTimeout(r, 10));
    const immediate = await s1.read(2, 0);
    assert.deepEqual(immediate, Uint8Array.of(0x43, 0x44));
    const remainder = await s1.read(5, 0);
    assert.deepEqual(remainder, Uint8Array.of(0x45));

    // drain() discards incoming noise without leaking into next read
    mock.pushRx(Uint8Array.of(0x99, 0x88));
    await s1.drain(15);
    const afterDrain = await s1.read(4, 0);
    assert.equal(afterDrain.length, 0);

    // Soft-close does NOT close physical port; second connect() reuses open port
    await s1.close();
    assert.equal(mock.closeCalls, 0);

    const s2 = await session.connect();
    mock.pushRx(Uint8Array.of(0x58));
    const afterReuse = await s2.read(1, 50);
    assert.deepEqual(afterReuse, Uint8Array.of(0x58));
    await s2.close();
    assert.equal(mock.openCalls.length, 1);
    assert.equal(mock.closeCalls, 0);
  } finally {
    await session.closeSession();
  }
  assert.equal(mock.closeCalls, 1);
});

test('openWebSerialSession: writeTimeoutMs reports actionable RTS/CTS stall error', async () => {
  const mock = createMockSerialPort();
  mock.setStallWrites(true);
  const session = await openWebSerialSession(mock.port, {
    baudRate: 19200,
    flowControl: 'hardware',
    writeTimeoutMs: 30,
  });
  try {
    const stream = await session.connect();
    await assert.rejects(() => stream.write(Uint8Array.of(S30.X)), /None \(3-wire cable\)/);
  } finally {
    await session.closeSession();
  }
});

test('openWebSerialSession: AbortSignal interrupts pending read', async () => {
  const mock = createMockSerialPort();
  const controller = new AbortController();
  const session = await openWebSerialSession(mock.port, {
    baudRate: 9600,
    flowControl: 'none',
    signal: controller.signal,
  });
  try {
    const stream = await session.connect();
    setTimeout(() => controller.abort(), 15);
    await assert.rejects(() => stream.read(10, 500), /cancelled/i);
  } finally {
    await session.closeSession();
  }
});

test('openWebSerialSession: disconnect rejects a pending drain and new connections', async () => {
  const mock = createMockSerialPort();
  const session = await openWebSerialSession(mock.port, { baudRate: 19200, flowControl: 'none' });
  const disconnected = { name: 'Error', message: 'Serial adapter disconnected.' };
  try {
    const stream = await session.connect();
    const draining = stream.drain(1);
    mock.port.dispatchEvent(new Event('disconnect'));
    await assert.rejects(draining, disconnected);
    await assert.rejects(session.connect(), disconnected);
  } finally {
    await session.closeSession();
  }
});

test('openWebSerialSession: enforces MAX_BUFFER_BYTES cap', async () => {
  const mock = createMockSerialPort();
  const session = await openWebSerialSession(mock.port, { baudRate: 19200, flowControl: 'none' });
  try {
    const stream = await session.connect();
    const bigChunk = new Uint8Array(64 * 1024);
    for (let i = 0; i < 6; i++) mock.pushRx(bigChunk);
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(MAX_BUFFER_BYTES === 256 * 1024);
    await assert.rejects(() => stream.read(1, 20), /buffer overflow/i);
  } finally {
    await session.closeSession();
  }
});

test('Series-30 over mock SerialPort: pullResidentsImage, pullTransactionsImage, sendResidentsImage (normal + H resume), getRelayCodes & setRelayCodes', async () => {
  const expectedImage = new Uint8Array(S30_IMAGE_SIZE);
  for (let i = 0; i < expectedImage.length; i++) expectedImage[i] = (i * 7 + 3) & 0xff;
  const expectedTx = new Uint8Array(S30_TRANSACTIONS_SIZE);
  for (let i = 0; i < expectedTx.length; i++) expectedTx[i] = (i * 13 + 5) & 0xff;

  const { mock, getReceivedSend, getSawResumeH, getRelayCmdSeen } = attachMockSeries30Board({
    masterCode: '1234',
    firmware: 0x32,
    image: expectedImage,
    transactions: expectedTx,
    relayBytes: packRelays('1000000000000000000'),
    dropFinalXOnce: true,
  });

  const session = await openWebSerialSession(mock.port, {
    baudRate: 19200,
    flowControl: 'hardware',
  });
  try {
    // 1. Pull residents (131,072 bytes)
    const pulled = await pullResidentsImage(session.connect, {
      masterCode: '1234',
      timing: FAST_TIMING,
    });
    assert.equal(pulled.length, S30_IMAGE_SIZE);
    assert.deepEqual(pulled, expectedImage);

    // 2. Pull transactions (100,006 bytes)
    const tx = await pullTransactionsImage(session.connect, {
      masterCode: '1234',
      timing: FAST_TIMING,
    });
    assert.equal(tx.length, S30_TRANSACTIONS_SIZE);
    assert.deepEqual(tx, expectedTx);

    // 3. Send residents with dropped final 'X' on attempt 1 -> 'H' resume on attempt 2 (returns firmware)
    const toSend = new Uint8Array(S30_IMAGE_SIZE).fill(0x55);
    const resumedResult = await sendResidentsImage(session.connect, toSend, {
      masterCode: '1234',
      stamp1: 1_700_000_123,
      now: () => new Date(1_700_000_456_000),
      timing: FAST_TIMING,
    });
    assert.equal(resumedResult.outcome, 'resumed');
    assert.equal(resumedResult.firmware, 0x32);
    assert.equal(getSawResumeH(), true);
    assert.equal(getReceivedSend().length, S30_IMAGE_SIZE);

    // 4. Normal send ('sent') with firmware returned
    const sentResult = await sendResidentsImage(session.connect, toSend, {
      masterCode: '1234',
      stamp1: 1_700_000_999,
      now: () => new Date(1_700_001_000_000),
      timing: FAST_TIMING,
    });
    assert.equal(sentResult.outcome, 'sent');
    assert.equal(sentResult.firmware, 0x32);

    // 5. Wrong master code fails non-retryably
    await assert.rejects(
      () => pullResidentsImage(session.connect, { masterCode: '9999', timing: FAST_TIMING }),
      (err: unknown) => err instanceof Series30Error && err.retryable === false,
    );

    // 6. Live relays read ('K'), set ('R' for relay 4), and re-read ('K') over single open SerialPort
    const initialCodes = await getRelayCodes(session.connect, { timing: FAST_TIMING });
    assert.equal(initialCodes, '1000000000000000000');

    const desiredCodes = '1001000000000000000';
    const setRes = await setRelayCodes(session.connect, initialCodes, desiredCodes, {
      timing: FAST_TIMING,
    });
    assert.equal(setRes.command, 'R');
    assert.equal(getRelayCmdSeen(), 'R');

    const updatedCodes = await getRelayCodes(session.connect, { timing: FAST_TIMING });
    assert.equal(updatedCodes, desiredCodes);

    // Physical port stayed open the entire time (never reopened across retries or relay steps)
    assert.equal(mock.openCalls.length, 1);
    assert.equal(mock.closeCalls, 0);
  } finally {
    await session.closeSession();
  }
  assert.equal(mock.closeCalls, 1);
});

test('H1: series30-stream masks info.config[0..3] as ** ** ** ** in status logs (pre-0x50 master code protection)', async () => {
  const { mock } = attachMockSeries30Board({
    masterCode: '4827',
    boardByte: 0x45,
    firmware: 0x32,
  });
  const logs: string[] = [];
  const session = await openWebSerialSession(mock.port, {
    baudRate: 19200,
    flowControl: 'hardware',
  });
  try {
    await pullResidentsImage(session.connect, {
      masterCode: '4827',
      timing: FAST_TIMING,
      onStatus: (line) => logs.push(line),
    });
  } finally {
    await session.closeSession();
  }

  const boardLine = logs.find((l) => l.startsWith('Board '));
  assert.ok(boardLine, 'expected Board/config status log line');
  assert.match(boardLine, /; config \*\* \*\* \*\* \*\* 0x00 0xf9 0xe0 0x00 0x00 0x00 0x00 0x32$/);
  for (const line of logs) {
    assert.ok(!line.includes('0x04 0x08 0x02 0x07'), `master code bytes leaked in log: ${line}`);
    assert.ok(!line.includes('4827'), `master code digits leaked in log: ${line}`);
  }
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function parseRequestBody(init?: RequestInit): Record<string, unknown> {
  if (typeof init?.body !== 'string') return {};
  return JSON.parse(init.body) as Record<string, unknown>;
}

test('M1 + G-B1: runWebSerialRelaysSet authorizes via /local-sync/begin BEFORE opening port, reads fresh K before toggle, and posts leaseId to /relay-event', async () => {
  // Board already has relay 0 AND relay 5 held open (even if stale UI thought otherwise)
  const { mock } = attachMockSeries30Board({
    relayBytes: packRelays('1000010000000000000'),
  });
  const timeline: string[] = [];
  const origOpen = mock.port.open.bind(mock.port);
  mock.port.open = async (options) => {
    timeline.push('serial:open');
    return origOpen(options);
  };

  const requests: { method: string; url: string; body: Record<string, unknown> }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    const method = init?.method ?? 'GET';
    const body = parseRequestBody(init);
    requests.push({ method, url, body });
    timeline.push(`${method} ${url}`);
    if (url.endsWith('/local-sync/begin')) {
      return Promise.resolve(
        jsonResponse({
          leaseId: 'lease-relay-1',
          what: 'relays',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          serialBaud: 19200,
        }),
      );
    }
    if (url.endsWith('/local-sync/relay-event')) {
      return Promise.resolve(jsonResponse({ ok: true }));
    }
    return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
  };

  try {
    // Toggle relay 3 ON — must preserve relay 0 and relay 5 from fresh 'K' read!
    const res = await runWebSerialRelaysSet('5551234567', 3, true, {
      port: mock.port,
      baudRate: 19200,
      flowControl: 'hardware',
      timing: FAST_TIMING,
    });

    assert.equal(res.command, 'R');
    assert.equal(res.codes, '1001010000000000000');

    // Verify ordering: begin BEFORE serial:open BEFORE relay-event
    assert.deepEqual(timeline, [
      'POST /api/gates/5551234567/local-sync/begin',
      'serial:open',
      'POST /api/gates/5551234567/local-sync/relay-event',
    ]);
    assert.deepEqual(must(requests[0]).body, { what: 'relays' });
    assert.deepEqual(must(requests[1]).body, {
      leaseId: 'lease-relay-1',
      relay: 3,
      on: true,
      command: 'R',
      codes: '1001010000000000000',
    });

    // Verify serial wire sequence: fresh 'K' read -> 'R' + 3 packed bytes -> post-toggle 'K' read
    const flatTx = mock.written.flatMap((c) => [...c]);
    const firstK = flatTx.indexOf(S30.K);
    const cmdR = flatTx.indexOf(S30.R);
    const secondK = flatTx.indexOf(S30.K, cmdR + 1);
    assert.ok(
      firstK >= 0 && cmdR > firstK && secondK > cmdR,
      `expected K -> R -> K sequence, got ${flatTx.join(',')}`,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('M1: runWebSerialRelaysSet aborts lease cleanly if serial open fails, and warns if relay-event fails after toggle', async () => {
  const { mock } = attachMockSeries30Board({
    relayBytes: packRelays('0'.repeat(19)),
  });
  const requests: { method: string; url: string; body: Record<string, unknown> }[] = [];
  const originalFetch = globalThis.fetch;

  // Case A: serial port open fails -> DELETE /local-sync/:leaseId called and error rethrown
  const failingPort: SerialPort = {
    ...mock.port,
    open() {
      return Promise.reject(new Error('Serial port busy'));
    },
  };
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    const method = init?.method ?? 'GET';
    const body = parseRequestBody(init);
    requests.push({ method, url, body });
    if (url.endsWith('/local-sync/begin')) {
      return Promise.resolve(
        jsonResponse({
          leaseId: 'lease-abort-1',
          what: 'relays',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          serialBaud: 19200,
        }),
      );
    }
    if (method === 'DELETE' && url.endsWith('/local-sync/lease-abort-1')) {
      return Promise.resolve(jsonResponse({ ok: true }));
    }
    return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
  };

  try {
    await assert.rejects(
      () =>
        runWebSerialRelaysSet('5551234567', 0, true, {
          port: failingPort,
          baudRate: 19200,
          flowControl: 'hardware',
          timing: FAST_TIMING,
        }),
      /Serial port busy/,
    );
    assert.equal(requests.length, 2);
    assert.equal(must(requests[1]).method, 'DELETE');
    assert.equal(must(requests[1]).url, '/api/gates/5551234567/local-sync/lease-abort-1');
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Case B (PB-1 e): physical toggle succeeds, then /relay-event fails -> LocalRelayUnconfirmedError + DELETE preserve afterCodes
  const caseBDeletes: Record<string, unknown>[] = [];
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/local-sync/begin')) {
      return Promise.resolve(
        jsonResponse({
          leaseId: 'lease-warn-1',
          what: 'relays',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          serialBaud: 19200,
        }),
      );
    }
    if (url.endsWith('/local-sync/relay-event')) {
      return Promise.resolve(jsonResponse({ error: 'Server restarting' }, 503));
    }
    if (method === 'DELETE') {
      caseBDeletes.push(parseRequestBody(init));
      return Promise.resolve(jsonResponse({ ok: true }));
    }
    return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
  };

  try {
    await assert.rejects(
      () =>
        runWebSerialRelaysSet('5551234567', 0, true, {
          port: mock.port,
          baudRate: 19200,
          flowControl: 'hardware',
          timing: FAST_TIMING,
        }),
      (err: unknown) =>
        err instanceof LocalRelayUnconfirmedError &&
        err.codes === '1000000000000000000' &&
        /Relay changed on the gate, but could not be recorded on the server: Server restarting/.test(
          err.message,
        ),
    );
    assert.equal(caseBDeletes.length, 1);
    assert.equal(must(caseBDeletes[0]).errorCode, 'LOCAL_RELAY_UNCONFIRMED');
    assert.equal(must(caseBDeletes[0]).relay, 0);
    assert.equal(must(caseBDeletes[0]).on, true);
    assert.equal(must(caseBDeletes[0]).codes, '1000000000000000000');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('PB-1 (a): abort while command-letter write is pending still sends packed bytes before any recovery K', async () => {
  const controller = new AbortController();
  let relayState = packRelays('0'.repeat(19));
  let mode: 'idle' | 'expect_relay_bytes' = 'idle';
  let relayBytes: number[] = [];
  let heldLetter = false;

  const mock = createMockSerialPort((copy, { pushRx }) => {
    if (copy.length === 1 && copy[0] === S30.K) {
      pushRx(relayState.slice());
      return undefined;
    }
    if (copy.length === 1 && copy[0] === S30.M && !heldLetter) {
      heldLetter = true;
      mode = 'expect_relay_bytes';
      controller.abort();
      return new Promise<void>((resolve) => {
        setTimeout(resolve, 40);
      });
    }
    if (mode === 'expect_relay_bytes') {
      relayBytes.push(...copy);
      if (relayBytes.length >= 3) {
        relayState = Uint8Array.from(relayBytes.slice(0, 3));
        relayBytes = [];
        mode = 'idle';
        pushRx(Uint8Array.of(S30.O));
      }
    }
    return undefined;
  });

  const deletes: Record<string, unknown>[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/local-sync/begin')) {
      return Promise.resolve(
        jsonResponse({
          leaseId: 'lease-pb1-a',
          what: 'relays',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          serialBaud: 19200,
        }),
      );
    }
    if (method === 'DELETE') {
      deletes.push(parseRequestBody(init));
      return Promise.resolve(jsonResponse({ ok: true }));
    }
    return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
  };

  try {
    await assert.rejects(
      () =>
        runWebSerialRelaysSet('5551234567', 0, true, {
          port: mock.port,
          baudRate: 19200,
          flowControl: 'hardware',
          signal: controller.signal,
          timing: FAST_TIMING,
        }),
      (err: unknown) =>
        err instanceof LocalRelayUnconfirmedError && err.codes === '1000000000000000000',
    );
    const writtenBytes = mock.written.flatMap((c) => [...c]);
    assert.equal(mock.openCalls.length, 2);
    const cmdM = writtenBytes.indexOf(S30.M);
    const recoveryK = writtenBytes.indexOf(S30.K, cmdM + 1);
    const recoveryK2 = writtenBytes.indexOf(S30.K, recoveryK + 1);
    assert.ok(
      cmdM >= 0 && recoveryK > cmdM + 3 && recoveryK2 > recoveryK,
      `expected M + 3 packed bytes before two recovery K reads, got ${writtenBytes.join(',')}`,
    );
    assert.equal(must(deletes[0]).errorCode, 'LOCAL_RELAY_UNCONFIRMED');
    assert.equal(must(deletes[0]).codes, '1000000000000000000');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('PB-1 (b): stalled command-letter write past 500ms cap marks writeFailed, skips recovery K, and omits codes in DELETE', async () => {
  const controller = new AbortController();
  const mock = createMockSerialPort((chunk, { pushRx }) => {
    if (chunk.length === 1 && chunk[0] === S30.K) {
      pushRx(packRelays('0'.repeat(19)));
      return undefined;
    }
    if (chunk.length === 1 && chunk[0] === S30.M) {
      controller.abort();
      return new Promise<void>(() => {
        /* intentionally stall past 500 ms abort cap */
      });
    }
    return undefined;
  });

  const deletes: Record<string, unknown>[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/local-sync/begin')) {
      return Promise.resolve(
        jsonResponse({
          leaseId: 'lease-pb1-b',
          what: 'relays',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          serialBaud: 19200,
        }),
      );
    }
    if (method === 'DELETE') {
      deletes.push(parseRequestBody(init));
      return Promise.resolve(jsonResponse({ ok: true }));
    }
    return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
  };

  try {
    await assert.rejects(
      () =>
        runWebSerialRelaysSet('5551234567', 0, true, {
          port: mock.port,
          baudRate: 19200,
          flowControl: 'hardware',
          signal: controller.signal,
          timing: FAST_TIMING,
        }),
      (err: unknown) => err instanceof LocalRelayUnconfirmedError && err.codes === undefined,
    );
    assert.equal(mock.openCalls.length, 1, 'writeFailed must skip opening second recovery session');
    assert.equal(must(deletes[0]).errorCode, 'LOCAL_RELAY_UNCONFIRMED');
    assert.equal('codes' in must(deletes[0]), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('PB-1 (c+d): post-dispatch cancel recovers codes via second session while heartbeat keeps lease alive', async () => {
  const controller = new AbortController();
  let relayState = packRelays('0'.repeat(19));
  let mode: 'idle' | 'expect_relay_bytes' = 'idle';
  let relayBytes: number[] = [];

  const mock = createMockSerialPort((copy, { pushRx }) => {
    if (copy.length === 1 && copy[0] === S30.K) {
      pushRx(relayState.slice());
      return;
    }
    if (copy.length === 1 && copy[0] === S30.M) {
      mode = 'expect_relay_bytes';
      return;
    }
    if (mode === 'expect_relay_bytes') {
      relayBytes.push(...copy);
      if (relayBytes.length >= 3) {
        relayState = Uint8Array.from(relayBytes.slice(0, 3));
        relayBytes = [];
        mode = 'idle';
        // Delay reply past heartbeat interval, then cancel before reply completes.
        setTimeout(() => controller.abort(), 65);
      }
    }
  });

  let heartbeats = 0;
  let leaseExpiresAt = Date.now() + 50;
  let deleteStatus = 0;
  let deleteBody: Record<string, unknown> = {};
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/local-sync/begin')) {
      return Promise.resolve(
        jsonResponse({
          leaseId: 'lease-pb1-cd',
          what: 'relays',
          expiresAt: new Date(leaseExpiresAt).toISOString(),
          serialBaud: 19200,
        }),
      );
    }
    if (url.endsWith('/heartbeat')) {
      heartbeats++;
      leaseExpiresAt = Date.now() + 120;
      return Promise.resolve(
        jsonResponse({ ok: true, expiresAt: new Date(leaseExpiresAt).toISOString() }),
      );
    }
    if (method === 'DELETE') {
      deleteBody = parseRequestBody(init);
      deleteStatus = Date.now() <= leaseExpiresAt ? 200 : 404;
      return Promise.resolve(jsonResponse({ ok: deleteStatus === 200 }, deleteStatus));
    }
    return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
  };

  try {
    await assert.rejects(
      () =>
        runWebSerialRelaysSet('5551234567', 0, true, {
          port: mock.port,
          baudRate: 19200,
          flowControl: 'hardware',
          signal: controller.signal,
          heartbeatIntervalMs: 20,
          timing: { ...FAST_TIMING, relayResponseMs: 500 },
        }),
      (err: unknown) =>
        err instanceof LocalRelayUnconfirmedError && err.codes === '1000000000000000000',
    );
    assert.equal(mock.openCalls.length, 2);
    assert.ok(heartbeats >= 1, `expected heartbeat to extend lease, saw ${heartbeats}`);
    assert.equal(deleteStatus, 200, 'heartbeat must keep lease valid for final DELETE');
    assert.equal(deleteBody.errorCode, 'LOCAL_RELAY_UNCONFIRMED');
    assert.equal(deleteBody.codes, '1000000000000000000');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('PB-1: rejecting second recovery port.close() discards codes in DELETE and LocalRelayUnconfirmedError', async () => {
  const controller = new AbortController();
  let relayState = packRelays('0'.repeat(19));
  let mode: 'idle' | 'expect_relay_bytes' = 'idle';
  let relayBytes: number[] = [];

  const mock = createMockSerialPort(
    (copy, { pushRx }) => {
      if (copy.length === 1 && copy[0] === S30.K) {
        pushRx(relayState.slice());
        return;
      }
      if (copy.length === 1 && copy[0] === S30.M) {
        mode = 'expect_relay_bytes';
        controller.abort();
        return;
      }
      if (mode === 'expect_relay_bytes') {
        relayBytes.push(...copy);
        if (relayBytes.length >= 3) {
          relayState = Uint8Array.from(relayBytes.slice(0, 3));
          relayBytes = [];
          mode = 'idle';
          pushRx(Uint8Array.of(S30.O));
        }
      }
    },
    {
      onClose: (call) => (call === 2 ? Promise.reject(new Error('port close failed')) : undefined),
    },
  );

  const deletes: Record<string, unknown>[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/local-sync/begin')) {
      return Promise.resolve(
        jsonResponse({
          leaseId: 'lease-pb1-close-fail',
          what: 'relays',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          serialBaud: 19200,
        }),
      );
    }
    if (method === 'DELETE') {
      deletes.push(parseRequestBody(init));
      return Promise.resolve(jsonResponse({ ok: true }));
    }
    return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
  };

  try {
    await assert.rejects(
      () =>
        runWebSerialRelaysSet('5551234567', 0, true, {
          port: mock.port,
          baudRate: 19200,
          flowControl: 'hardware',
          signal: controller.signal,
          timing: FAST_TIMING,
        }),
      (err: unknown) => err instanceof LocalRelayUnconfirmedError && err.codes === undefined,
    );
    assert.equal(mock.openCalls.length, 2);
    assert.equal(mock.closeCalls, 2);
    assert.equal(deletes.length, 1);
    assert.equal(must(deletes[0]).errorCode, 'LOCAL_RELAY_UNCONFIRMED');
    assert.equal('codes' in must(deletes[0]), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('A-1: fatal read error after M before packed marks writeFailed, skips recovery K, and omits codes in DELETE', async () => {
  const mock = createMockSerialPort((copy, { pushRx }) => {
    if (copy.length === 1 && copy[0] === S30.K) {
      pushRx(packRelays('0'.repeat(19)));
      return;
    }
    if (copy.length === 1 && copy[0] === S30.M) {
      setTimeout(() => {
        mock.errorRx(Object.assign(new Error('Fatal read error'), { name: 'UnknownError' }));
      }, 10);
    }
  });

  const deletes: Record<string, unknown>[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/local-sync/begin')) {
      return Promise.resolve(
        jsonResponse({
          leaseId: 'lease-a1',
          what: 'relays',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          serialBaud: 19200,
        }),
      );
    }
    if (method === 'DELETE') {
      deletes.push(parseRequestBody(init));
      return Promise.resolve(jsonResponse({ ok: true }));
    }
    return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
  };

  try {
    await assert.rejects(
      () =>
        runWebSerialRelaysSet('5551234567', 0, true, {
          port: mock.port,
          baudRate: 19200,
          flowControl: 'hardware',
          timing: { ...FAST_TIMING, relaySetDelayMs: 50 },
        }),
      (err: unknown) => err instanceof LocalRelayUnconfirmedError && err.codes === undefined,
    );
    const writtenBytes = mock.written.flatMap((c) => [...c]);
    const cmdM = writtenBytes.indexOf(S30.M);
    assert.equal(mock.openCalls.length, 1);
    assert.ok(cmdM >= 0 && writtenBytes.indexOf(S30.K, cmdM + 1) === -1);
    assert.equal(must(deletes[0]).errorCode, 'LOCAL_RELAY_UNCONFIRMED');
    assert.equal('codes' in must(deletes[0]), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('A-2: delayed O before first recovery K reply discards unconfirmed codes', async () => {
  const controller = new AbortController();
  let relayState = packRelays('0'.repeat(19));
  let mode: 'idle' | 'expect_relay_bytes' = 'idle';
  let relayBytes: number[] = [];
  let kCount = 0;

  const mock = createMockSerialPort((copy, { pushRx }) => {
    if (copy.length === 1 && copy[0] === S30.K) {
      kCount++;
      if (kCount === 2) pushRx(Uint8Array.of(S30.O));
      pushRx(relayState.slice());
      return;
    }
    if (copy.length === 1 && copy[0] === S30.M) {
      mode = 'expect_relay_bytes';
      controller.abort();
      return;
    }
    if (mode === 'expect_relay_bytes') {
      relayBytes.push(...copy);
      if (relayBytes.length >= 3) {
        relayState = Uint8Array.from(relayBytes.slice(0, 3));
        relayBytes = [];
        mode = 'idle';
      }
    }
  });

  const deletes: Record<string, unknown>[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/local-sync/begin')) {
      return Promise.resolve(
        jsonResponse({
          leaseId: 'lease-a2',
          what: 'relays',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          serialBaud: 19200,
        }),
      );
    }
    if (method === 'DELETE') {
      deletes.push(parseRequestBody(init));
      return Promise.resolve(jsonResponse({ ok: true }));
    }
    return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
  };

  try {
    await assert.rejects(
      () =>
        runWebSerialRelaysSet('5551234567', 0, true, {
          port: mock.port,
          baudRate: 19200,
          flowControl: 'hardware',
          signal: controller.signal,
          timing: FAST_TIMING,
        }),
      (err: unknown) => err instanceof LocalRelayUnconfirmedError && err.codes === undefined,
    );
    assert.equal(mock.openCalls.length, 2);
    assert.equal(kCount, 3);
    assert.equal(must(deletes[0]).errorCode, 'LOCAL_RELAY_UNCONFIRMED');
    assert.equal('codes' in must(deletes[0]), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('A-4: recovery past 2 s deadline with slow close waits for port close before settling', async () => {
  const controller = new AbortController();
  let relayState = packRelays('0'.repeat(19));
  let mode: 'idle' | 'expect_relay_bytes' = 'idle';
  let relayBytes: number[] = [];
  let kCount = 0;
  let secondCloseFinished = false;

  const mock = createMockSerialPort(
    (copy, { pushRx }) => {
      if (copy.length === 1 && copy[0] === S30.K) {
        kCount++;
        if (kCount === 1) pushRx(relayState.slice());
        return;
      }
      if (copy.length === 1 && copy[0] === S30.M) {
        mode = 'expect_relay_bytes';
        controller.abort();
        return;
      }
      if (mode === 'expect_relay_bytes') {
        relayBytes.push(...copy);
        if (relayBytes.length >= 3) {
          relayState = Uint8Array.from(relayBytes.slice(0, 3));
          relayBytes = [];
          mode = 'idle';
          pushRx(Uint8Array.of(S30.O));
        }
      }
    },
    {
      onClose: (call) => {
        if (call === 2) {
          return new Promise<void>((resolve) => {
            setTimeout(() => {
              secondCloseFinished = true;
              resolve();
            }, 150);
          });
        }
        return undefined;
      },
    },
  );

  const deletes: Record<string, unknown>[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    const method = init?.method ?? 'GET';
    if (url.endsWith('/local-sync/begin')) {
      return Promise.resolve(
        jsonResponse({
          leaseId: 'lease-a4',
          what: 'relays',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          serialBaud: 19200,
        }),
      );
    }
    if (method === 'DELETE') {
      deletes.push(parseRequestBody(init));
      return Promise.resolve(jsonResponse({ ok: true }));
    }
    return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
  };

  try {
    await assert.rejects(
      () =>
        runWebSerialRelaysSet('5551234567', 0, true, {
          port: mock.port,
          baudRate: 19200,
          flowControl: 'hardware',
          signal: controller.signal,
          timing: { ...FAST_TIMING, relayResponseMs: 5_000 },
        }),
      (err: unknown) => err instanceof LocalRelayUnconfirmedError && err.codes === undefined,
    );
    assert.equal(secondCloseFinished, true, 'must wait for slow recovery port.close()');
    assert.equal(mock.openCalls.length, 2);
    assert.equal(mock.closeCalls, 2);
    assert.equal(must(deletes[0]).errorCode, 'LOCAL_RELAY_UNCONFIRMED');
    assert.equal('codes' in must(deletes[0]), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('PB-11: aborting AddGate or LoginVerify before commit skips server POST', async () => {
  const image = new Uint8Array(S30_IMAGE_SIZE).fill(0x22);
  const { mock } = attachMockSeries30Board({ masterCode: '1234', firmware: 0x32, image });
  let fetchCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    fetchCalls++;
    return Promise.resolve(jsonResponse({ ok: true }));
  };

  const origClose = mock.port.close.bind(mock.port);
  let abortOnClose: AbortController | null = null;
  mock.port.close = async () => {
    abortOnClose?.abort();
    await origClose();
  };

  try {
    const addController = new AbortController();
    abortOnClose = addController;
    await assert.rejects(
      () =>
        runWebSerialAddGate({
          port: mock.port,
          baudRate: 19200,
          flowControl: 'hardware',
          masterCode: '1234',
          systemFamily: 'series30',
          gateConfig: {},
          signal: addController.signal,
          timing: FAST_TIMING,
        }),
      /cancelled/i,
    );
    assert.equal(fetchCalls, 0);

    const verifyController = new AbortController();
    abortOnClose = verifyController;
    await assert.rejects(
      () =>
        runWebSerialLoginVerify('5551234567', {
          port: mock.port,
          baudRate: 19200,
          flowControl: 'hardware',
          masterCode: '1234',
          systemFamily: 'series30',
          signal: verifyController.signal,
          timing: FAST_TIMING,
        }),
      /cancelled/i,
    );
    assert.equal(fetchCalls, 0);
  } finally {
    mock.port.close = origClose;
    globalThis.fetch = originalFetch;
  }
});

test('L3 + L5 + M2: runWebSerialSend buffers multiple logLines per heartbeat, logs changedBlocks & drift warning, and surfaces M2/409 errors cleanly', async () => {
  const image = new Uint8Array(S30_IMAGE_SIZE).fill(0x42);
  const { mock } = attachMockSeries30Board({
    masterCode: '1234',
    firmware: 0x32,
    image,
  });
  const heartbeats: { phase?: string; logLines?: string[] }[] = [];
  const clientLogs: string[] = [];
  let completeMode: 'ok' | '503' | '409' = 'ok';

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    const method = init?.method ?? 'GET';
    const body = parseRequestBody(init);
    if (url.endsWith('/local-sync/begin')) {
      return Promise.resolve(
        jsonResponse({
          leaseId: 'lease-send-1',
          what: 'send',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          masterCode: '1234',
          serialBaud: 19200,
          sendImageB64: bytesToBase64(image),
          changedBlocks: { 'names.bin': [0, 3], 'phone.bin': [1] },
        }),
      );
    }
    if (url.endsWith('/heartbeat')) {
      heartbeats.push(body);
      return Promise.resolve(
        jsonResponse({ ok: true, expiresAt: new Date(Date.now() + 60_000).toISOString() }),
      );
    }
    if (url.endsWith('/complete')) {
      if (completeMode === '503')
        return Promise.resolve(jsonResponse({ error: 'Server restarting' }, 503));
      if (completeMode === '409')
        return Promise.resolve(jsonResponse({ error: 'Board verify mismatch' }, 409));
      return Promise.resolve(jsonResponse({ ok: true, summary: 'Sent and verified', log: [] }));
    }
    if (method === 'DELETE') {
      return Promise.resolve(jsonResponse({ ok: true }));
    }
    return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
  };

  try {
    // 1. Happy path with preview drift -> verifies L3 (buffered logLines) and L5 (changedBlocks + drift note)
    const reply = await runWebSerialSend('5551234567', {
      port: mock.port,
      baudRate: 19200,
      flowControl: 'hardware',
      timing: FAST_TIMING,
      expectedDiffHash: 'a'.repeat(64),
      onLog: (line) => clientLogs.push(line),
    });
    assert.equal(reply.ok, true);
    assert.ok(clientLogs.some((l) => l.includes('Prepared send: 3 changed block(s)')));

    // First heartbeat (at 'writing') must carry all buffered pre-write lines, not just the last one!
    assert.ok(heartbeats.length >= 2);
    const firstBatch = must(heartbeats[0]).logLines ?? [];
    assert.ok(
      firstBatch.length >= 3,
      `expected >=3 buffered logLines in first heartbeat, got ${JSON.stringify(firstBatch)}`,
    );
    assert.ok(firstBatch.some((l) => l.includes('Prepared send: 3 changed block(s)')));
    assert.ok(firstBatch.some((l) => l.includes('Opening serial port')));

    // Second heartbeat (at 'verifying') must carry intermediate send lines ('Sent ...') and NOT re-send drained lines!
    const secondBatch = must(heartbeats[1]).logLines ?? [];
    assert.ok(
      secondBatch.length >= 2,
      `expected >=2 buffered logLines in second heartbeat, got ${JSON.stringify(secondBatch)}`,
    );
    assert.ok(
      !secondBatch.some((l) => l.includes('Opening serial port')),
      'previously sent log lines should be drained',
    );
    assert.ok(secondBatch.some((l) => l.includes('Send complete. Pulling board image to verify')));

    // 2. M2: /complete HTTP 503 throws clear recovery error
    completeMode = '503';
    await assert.rejects(
      () =>
        runWebSerialSend('5551234567', {
          port: mock.port,
          baudRate: 19200,
          flowControl: 'hardware',
          timing: FAST_TIMING,
          expectedDiffHash: 'a'.repeat(64),
        }),
      /The gate image was written and verified on the board, but the server could not record completion/,
    );

    // 3. M2 + G-B3: /complete HTTP 409 preserves ApiError status === 409 and mismatch message
    completeMode = '409';
    await assert.rejects(
      () =>
        runWebSerialSend('5551234567', {
          port: mock.port,
          baudRate: 19200,
          flowControl: 'hardware',
          timing: FAST_TIMING,
          expectedDiffHash: 'a'.repeat(64),
        }),
      (err: unknown) =>
        err instanceof ApiError && err.status === 409 && err.message === 'Board verify mismatch',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('firmwareRange accepts [0x15, 0x1e] bounds, refuses outside range, and default refuses 0x1e', async () => {
  for (const fw of [0x15, 0x1e]) {
    const { mock } = attachMockSeries30Board({ firmware: fw });
    const session = await openWebSerialSession(mock.port, {
      baudRate: 19200,
      flowControl: 'hardware',
    });
    try {
      const img = await pullResidentsImage(session.connect, {
        masterCode: '1234',
        timing: FAST_TIMING,
        firmwareRange: [0x15, 0x1e],
      });
      assert.equal(img.length, S30_IMAGE_SIZE);
    } finally {
      await session.closeSession();
    }
  }

  for (const fw of [0x14, 0x1f]) {
    const { mock } = attachMockSeries30Board({ firmware: fw });
    const session = await openWebSerialSession(mock.port, {
      baudRate: 19200,
      flowControl: 'hardware',
    });
    try {
      await assert.rejects(
        () =>
          pullResidentsImage(session.connect, {
            masterCode: '1234',
            timing: FAST_TIMING,
            firmwareRange: [0x15, 0x1e],
          }),
        (err: unknown) =>
          err instanceof Series30Error &&
          !err.retryable &&
          err.message.includes('this gate needs 0x15-0x1e'),
      );
    } finally {
      await session.closeSession();
    }
  }

  const { mock } = attachMockSeries30Board({ firmware: 0x1e });
  const session = await openWebSerialSession(mock.port, {
    baudRate: 19200,
    flowControl: 'hardware',
  });
  try {
    await assert.rejects(
      () => pullResidentsImage(session.connect, { masterCode: '1234', timing: FAST_TIMING }),
      (err: unknown) =>
        err instanceof Series30Error &&
        !err.retryable &&
        err.message.includes('this gate needs 0x1f-0x32'),
    );
  } finally {
    await session.closeSession();
  }
});

test('expectedStamps matches send, refuses mismatch without retry or D, and skips blank/noBoardInfo/null/resume', async () => {
  const image = new Uint8Array(S30_IMAGE_SIZE).fill(0x55);

  // Match succeeds
  {
    const { mock } = attachMockSeries30Board({ stamp1: 111, stamp2: 222 });
    const session = await openWebSerialSession(mock.port, {
      baudRate: 19200,
      flowControl: 'hardware',
    });
    try {
      const res = await sendResidentsImage(session.connect, image, {
        masterCode: '1234',
        timing: FAST_TIMING,
        expectedStamps: { stamp1: 111, stamp2: 222 },
      });
      assert.equal(res.outcome, 'sent');
    } finally {
      await session.closeSession();
    }
  }

  // Mismatch throws BOARD_CHANGED_OUT_OF_BAND, not retried, no 'D' written
  {
    const { mock } = attachMockSeries30Board({ stamp1: 999, stamp2: 888 });
    const session = await openWebSerialSession(mock.port, {
      baudRate: 19200,
      flowControl: 'hardware',
    });
    let connects = 0;
    const countingConnect = () => {
      connects++;
      return session.connect();
    };
    try {
      await assert.rejects(
        () =>
          sendResidentsImage(countingConnect, image, {
            masterCode: '1234',
            timing: FAST_TIMING,
            now: () => new Date(2026, 0, 2, 10, 5),
            expectedStamps: { stamp1: 111, stamp2: 222 },
          }),
        (err: unknown) =>
          err instanceof Series30Error &&
          err.code === 'BOARD_CHANGED_OUT_OF_BAND' &&
          !err.retryable,
      );
      assert.equal(connects, 1);
      assert.equal(
        mock.written.some((chunk) => chunk.length === 1 && chunk[0] === S30.D),
        false,
      );
    } finally {
      await session.closeSession();
    }
  }

  // Skip cases: 0/0, 0xFFFFFFFF/0xFFFFFFFF, !hasBoardInfo, expectedStamps: null
  const skipCases = [
    { stamp1: 0, stamp2: 0, expectedStamps: { stamp1: 111, stamp2: 222 } },
    { stamp1: 0xffffffff, stamp2: 0xffffffff, expectedStamps: { stamp1: 111, stamp2: 222 } },
    { stamp1: 999, stamp2: 888, noBoardInfo: true, expectedStamps: { stamp1: 111, stamp2: 222 } },
    { stamp1: 999, stamp2: 888, expectedStamps: null },
  ];
  for (const cfg of skipCases) {
    const { mock } = attachMockSeries30Board(cfg);
    const session = await openWebSerialSession(mock.port, {
      baudRate: 19200,
      flowControl: 'hardware',
    });
    try {
      const res = await sendResidentsImage(session.connect, image, {
        masterCode: '1234',
        timing: FAST_TIMING,
        expectedStamps: cfg.expectedStamps,
      });
      assert.equal(res.outcome, 'sent');
    } finally {
      await session.closeSession();
    }
  }

  // Resume skips stamp check and sends 'H'
  {
    const board = attachMockSeries30Board({ stamp1: 111, stamp2: 222, dropFinalXOnce: true });
    const session = await openWebSerialSession(board.mock.port, {
      baudRate: 19200,
      flowControl: 'hardware',
    });
    try {
      const res = await sendResidentsImage(session.connect, image, {
        masterCode: '1234',
        timing: FAST_TIMING,
        expectedStamps: { stamp1: 111, stamp2: 222 },
      });
      assert.equal(res.outcome, 'resumed');
      assert.equal(board.getSawResumeH(), true);
    } finally {
      await session.closeSession();
    }
  }
});

test('sendResidentsImage skips expectedStamps check on retry after first D wrote new header stamps', async () => {
  const image = new Uint8Array(S30_IMAGE_SIZE).fill(0x61);
  const { mock } = attachMockSeries30Board({
    stamp1: 100,
    stamp2: 200,
    abortSendAt: 0x400,
    takesHeaderStamps: true,
  });
  const session = await openWebSerialSession(mock.port, {
    baudRate: 19200,
    flowControl: 'hardware',
  });
  let connects = 0;
  try {
    const res = await sendResidentsImage(
      () => {
        connects++;
        return session.connect();
      },
      image,
      {
        masterCode: '1234',
        timing: FAST_TIMING,
        stamp1: 1_767_323_000,
        expectedStamps: { stamp1: 100, stamp2: 200 },
      },
    );
    assert.equal(res.outcome, 'sent');
    assert.equal(connects, 2);
  } finally {
    await session.closeSession();
  }
});

test('runWebSerialSend passes expectedStamps/firmwareRange, sends errorCode on OOB abort, and posts forceOverwrite', async () => {
  const image = new Uint8Array(S30_IMAGE_SIZE).fill(0x42);
  // Firmware 0x1e only stores 3 header chunks (0x000..0xBFF); [0xC00, 0xF80) must be 0xFF (L-2).
  image.fill(0xff, 0xc00, 0xf80);
  const beginBodies: Record<string, unknown>[] = [];
  const deleteBodies: Record<string, unknown>[] = [];
  const originalFetch = globalThis.fetch;

  const setupFetch = (beginReply: Record<string, unknown>) => {
    globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = init?.method ?? 'GET';
      const body = parseRequestBody(init);
      if (url.endsWith('/local-sync/begin')) {
        beginBodies.push(body);
        return Promise.resolve(jsonResponse(beginReply));
      }
      if (url.endsWith('/heartbeat')) {
        return Promise.resolve(
          jsonResponse({ ok: true, expiresAt: new Date(Date.now() + 60_000).toISOString() }),
        );
      }
      if (url.endsWith('/complete')) {
        return Promise.resolve(jsonResponse({ ok: true, summary: 'Sent and verified', log: [] }));
      }
      if (method === 'DELETE') {
        deleteBodies.push(body);
        return Promise.resolve(jsonResponse({ ok: true }));
      }
      return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
    };
  };

  try {
    // 1. Mismatch aborts with errorCode BOARD_CHANGED_OUT_OF_BAND on DELETE release
    const mismatchBoard = attachMockSeries30Board({
      firmware: 0x1e,
      stamp1: 999,
      stamp2: 888,
      image,
    });
    setupFetch({
      leaseId: 'lease-oob-1',
      what: 'send',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      masterCode: '1234',
      serialBaud: 19200,
      sendImageB64: bytesToBase64(image),
      expectedStamps: { stamp1: 111, stamp2: 222 },
      firmwareRange: [0x15, 0x1e],
    });
    await assert.rejects(
      () =>
        runWebSerialSend('5551234567', {
          port: mismatchBoard.mock.port,
          baudRate: 19200,
          flowControl: 'hardware',
          timing: FAST_TIMING,
          expectedDiffHash: 'a'.repeat(64),
        }),
      (err: unknown) => err instanceof Series30Error && err.code === 'BOARD_CHANGED_OUT_OF_BAND',
    );
    assert.deepEqual(beginBodies[0], { what: 'send', expectedDiffHash: 'a'.repeat(64) });
    assert.equal(deleteBodies[0]?.errorCode, 'BOARD_CHANGED_OUT_OF_BAND');

    // 2. forceOverwrite posts forceOverwrite: true and honors firmwareRange [0x15, 0x1e]
    const matchBoard = attachMockSeries30Board({ firmware: 0x1e, stamp1: 111, stamp2: 222, image });
    setupFetch({
      leaseId: 'lease-oob-2',
      what: 'send',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      masterCode: '1234',
      serialBaud: 19200,
      sendImageB64: bytesToBase64(image),
      expectedStamps: null,
      firmwareRange: [0x15, 0x1e],
    });
    const ok = await runWebSerialSend('5551234567', {
      port: matchBoard.mock.port,
      baudRate: 19200,
      flowControl: 'hardware',
      timing: FAST_TIMING,
      expectedDiffHash: 'b'.repeat(64),
      forceOverwrite: true,
    });
    assert.equal(ok.ok, true);
    assert.deepEqual(beginBodies[1], {
      what: 'send',
      forceOverwrite: true,
      expectedDiffHash: 'b'.repeat(64),
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('runWebSerialAddGate posts systemFamily and board profile fields at top level and passes firmwareRange', async () => {
  const image = new Uint8Array(S30_IMAGE_SIZE).fill(0x33);
  const { mock } = attachMockSeries30Board({ firmware: 0x1e, image });
  let posted = false;
  let postedBody: Record<string, unknown> = {};
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(requestUrl(input), '/api/gates/local-serial');
    posted = true;
    postedBody = parseRequestBody(init);
    return Promise.resolve(jsonResponse({ ok: true, phoneNumber: '5550001111', added: true }));
  };

  try {
    const reply = await runWebSerialAddGate({
      port: mock.port,
      baudRate: 19200,
      flowControl: 'hardware',
      timing: FAST_TIMING,
      phoneNumber: '5550001111',
      masterCode: '1234',
      systemFamily: 'series30',
      boardModel: '1835',
      boardRevision: 'M',
      memPlus: 'Y',
      firmwareRange: [0x15, 0x1e],
      gateConfig: { siteName: 'Synthetic Test Gate' },
    });
    assert.equal(reply.ok, true);
    assert.equal(posted, true);
    assert.equal(postedBody.systemFamily, 'series30');
    assert.equal(postedBody.boardModel, '1835');
    assert.equal(postedBody.boardRevision, 'M');
    assert.equal(postedBody.memPlus, 'Y');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('runWebSerialAddGate omits boardRevision when boardModel is not set', async () => {
  const image = new Uint8Array(S30_IMAGE_SIZE).fill(0x33);
  const { mock } = attachMockSeries30Board({ firmware: 0x1e, image });
  let postedBody: Record<string, unknown> = {};
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(requestUrl(input), '/api/gates/local-serial');
    postedBody = parseRequestBody(init);
    return Promise.resolve(jsonResponse({ ok: true, phoneNumber: '5550001112', added: true }));
  };

  try {
    await runWebSerialAddGate({
      port: mock.port,
      baudRate: 19200,
      flowControl: 'hardware',
      timing: FAST_TIMING,
      phoneNumber: '5550001112',
      masterCode: '1234',
      systemFamily: 'series30',
      boardModel: null,
      boardRevision: 'M',
      firmwareRange: [0x15, 0x1e],
      gateConfig: { siteName: 'Synthetic Test Gate' },
    });
    assert.equal('boardModel' in postedBody, false);
    assert.equal('boardRevision' in postedBody, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('runWebSerialSend tags only complete 409 as verification mismatch (never begin 409)', async () => {
  const image = new Uint8Array(S30_IMAGE_SIZE).fill(0x55);
  // Firmware 0x1e only stores 3 header chunks (0x000..0xBFF); [0xC00, 0xF80) must be 0xFF (L-2).
  image.fill(0xff, 0xc00, 0xf80);
  const originalFetch = globalThis.fetch;
  let deleteCalls = 0;

  try {
    // 1. begin 409 must NOT be marked as a send verification mismatch.
    const beginBoard = attachMockSeries30Board({ firmware: 0x1e, stamp1: 111, stamp2: 222, image });
    globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      if (url.endsWith('/local-sync/begin')) {
        return Promise.resolve(
          new Response(JSON.stringify({ error: 'Another sync is already active.' }), {
            status: 409,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected fetch: ${init?.method ?? 'GET'} ${url}`));
    };
    await assert.rejects(
      () =>
        runWebSerialSend('5551234567', {
          port: beginBoard.mock.port,
          baudRate: 19200,
          flowControl: 'hardware',
          timing: FAST_TIMING,
          expectedDiffHash: 'a'.repeat(64),
        }),
      (err: unknown) =>
        err instanceof ApiError && err.status === 409 && !isSendVerificationMismatch(err),
    );

    // 2. complete 409 MUST be marked as a send verification mismatch and must NOT release the lease.
    const completeBoard = attachMockSeries30Board({
      firmware: 0x1e,
      stamp1: 111,
      stamp2: 222,
      image,
    });
    globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/local-sync/begin')) {
        return Promise.resolve(
          jsonResponse({
            leaseId: 'lease-409-complete',
            what: 'send',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            masterCode: '1234',
            serialBaud: 19200,
            sendImageB64: bytesToBase64(image),
            expectedStamps: { stamp1: 111, stamp2: 222 },
            firmwareRange: [0x15, 0x1e],
          }),
        );
      }
      if (url.endsWith('/heartbeat')) {
        return Promise.resolve(
          jsonResponse({ ok: true, expiresAt: new Date(Date.now() + 60_000).toISOString() }),
        );
      }
      if (url.endsWith('/complete')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              error: 'Verification mismatch after send.',
              code: 'VERIFICATION_MISMATCH',
            }),
            {
              status: 409,
              headers: { 'content-type': 'application/json' },
            },
          ),
        );
      }
      if (method === 'DELETE') {
        deleteCalls += 1;
        return Promise.resolve(jsonResponse({ ok: true }));
      }
      return Promise.reject(new Error(`Unexpected fetch: ${method} ${url}`));
    };
    await assert.rejects(
      () =>
        runWebSerialSend('5551234567', {
          port: completeBoard.mock.port,
          baudRate: 19200,
          flowControl: 'hardware',
          timing: FAST_TIMING,
          expectedDiffHash: 'a'.repeat(64),
        }),
      (err: unknown) =>
        err instanceof ApiError && err.status === 409 && isSendVerificationMismatch(err),
    );
    assert.equal(deleteCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('openBridgeSerialProvisioner recovers at newline after oversized line and emits surrounding valid lines in the same chunk', async () => {
  const validInfo = JSON.stringify({
    ok: true,
    deviceId: '0123456789abcdef',
    boardVariant: 'p4-eth',
    chipRev: '3.0',
    keySource: 'ecdsa_efuse',
    firmware: '1.18.0',
    linked: false,
    features: ['ethernet'],
    network: { link: 'ethernet', ip: '192.168.1.10' },
    server: { host: 'gate.example.com', state: 'connected' },
  });
  const te = new TextEncoder();
  let cmdCount = 0;
  const mock = createMockSerialPort((_chunk, { pushRx }) => {
    cmdCount += 1;
    if (cmdCount === 1) {
      // Oversized line (> 2048 bytes) followed immediately by a valid info response in one chunk.
      pushRx(te.encode(`${'x'.repeat(2500)}\n${validInfo}\n`));
      return;
    }
    if (cmdCount === 2) {
      // Valid line BEFORE oversized line AND valid line AFTER oversized line in one chunk.
      const first = JSON.stringify({ ok: true, configured: true, restart: true });
      const after = JSON.stringify({ ok: true, configured: false, restart: false });
      pushRx(te.encode(`${first}\n${'y'.repeat(2500)}\n${after}\n`));
      return;
    }
    if (cmdCount === 3) {
      // Fragmented oversized line split across two chunks, with valid line trailing chunk 2.
      pushRx(te.encode('z'.repeat(1600)));
      queueMicrotask(() => {
        pushRx(te.encode(`${'z'.repeat(900)}\n${JSON.stringify({ ok: true })}\n`));
      });
    }
  });

  const prov = await openBridgeSerialProvisioner(mock.port, {
    commandTimeoutMs: 500,
    bootRetryDelayMs: 5,
    infoBootRetries: 0,
  });
  try {
    const info = await prov.info();
    assert.equal(info.deviceId, '0123456789abcdef');
    assert.deepEqual(await prov.configure({ serverHost: 'gate.example.com' }, info.features), {
      ok: true,
      configured: true,
      restart: true,
    });
    assert.deepEqual(await prov.identify(3), { ok: true });
  } finally {
    await prov.close();
  }
});
