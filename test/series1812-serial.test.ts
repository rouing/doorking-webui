import test from 'node:test';
import assert from 'node:assert/strict';
import { must } from './helpers.ts';

import { DEFAULT_REQUEST_TIMEOUT_MS, TRANSFER_TIMEOUT_MS } from '../src/api.ts';
import { base64ToBytes } from '../src/lib/shared.ts';
import {
  loadWebSerialPrefs,
  runWebSerialLoginVerify,
  runWebSerialPull,
  runWebSerialSend,
} from '../src/serial/local-sync.ts';
import {
  DATA1812_BLOCK_SIZE,
  DATA1812_SIZE,
  S1812,
  S1812_AUTH_BLOCK_NETWORK,
  S1812_AUTH_BLOCK_SERIAL,
  S1812_TX_BASE_ADDR,
  S1812_TX_END_ADDR,
  S1812_TX_SIZE,
  Series1812Error,
  TROUBLESHOOTING_OFFSET,
  TROUBLESHOOTING_SIZE,
  checksum1812,
  encodeClock1812,
  encodeFrame1812,
  handshake1812,
  parseHandshake1812,
  pullResidents1812,
  pullTransactions1812,
  sendResidents1812,
  series1812VerifyIgnore,
  type Series1812Timing,
} from '@rouing/doorking-protocol/series1812';
import { openWebSerialSession } from '../src/serial/web-serial-stream.ts';

const FAST: Partial<Series1812Timing> = {
  preFlushMs: 2,
  frameTimeoutMs: 100,
  clockTimeoutMs: 100,
  resetDelayMs: 0,
  disconnectDelayMs: 0,
  writePollDelayMs: 0,
  blockRetries: 4,
  clockRetries: 4,
  sessionRetries: 3,
};

interface MockSerialPortHandle {
  port: SerialPort;
  readonly openCalls: SerialOptions[];
  readonly closeCalls: number;
}

interface MockBoardConfig {
  boardAscii?: string;
  masterCode?: number;
  dataImage?: Uint8Array;
  txImage?: Uint8Array;
  tail?: Uint8Array;
  busyPollsPerBlock?: number;
  onChecksum?: (ctx: { addr: number; opCount: number; lastBlock: Uint8Array }) => number | null;
  onReadBlock?: (ctx: {
    addr: number;
    phase: string;
    opCount: number;
    seq: number;
  }) => 'ok' | 'nak' | 'bad_len';
  onWriteBlock?: (ctx: { addr: number; opCount: number; payload: Uint8Array }) => 'ok' | 'nak';
  onQueryAddr?: (ctx: {
    addr: number;
    mode: 'none' | 'data' | 'tx' | 'send';
    opCount: number;
  }) => number;
  onSetClock?: (ctx: {
    payload: Uint8Array;
    attempt: number;
  }) => number | { replyOp: number; advanceMs?: number };
  onReset?: (ctx: { resetAttempt: number }) => 'ok' | 'timeout' | 'bad_len' | 'stray_byte';
  onAdvanceClock?: (ms: number) => void;
}

interface MockBoardState {
  handle: MockSerialPortHandle;
  commands: Array<{ op: number; seq: number; payload: Uint8Array }>;
  receivedData: Uint8Array;
  committedBlocks: number;
  resets: number;
  disconnected: boolean;
  clockPayloads: Uint8Array[];
  addrSeeks: number[];
  authReadSizes: number[];
}

// Disassembly-faithful DoorKing 1812 simulator attached to a mock Web Serial SerialPort.
function createMock1812SerialPort(cfg: MockBoardConfig = {}): MockBoardState {
  const boardAscii = cfg.boardAscii ?? '1971015AA';
  const masterCode = cfg.masterCode ?? 1234;
  const dataImage = cfg.dataImage
    ? new Uint8Array(cfg.dataImage)
    : new Uint8Array(DATA1812_SIZE).fill(0xff);
  dataImage[0] = masterCode & 0xff;
  dataImage[1] = (masterCode >> 8) & 0xff;
  const txImage = cfg.txImage
    ? new Uint8Array(cfg.txImage)
    : new Uint8Array(S1812_TX_SIZE).fill(0xff);
  const tail = cfg.tail
    ? new Uint8Array(cfg.tail)
    : new Uint8Array(TROUBLESHOOTING_SIZE).fill(0x42);

  const commands: Array<{ op: number; seq: number; payload: Uint8Array }> = [];
  const clockPayloads: Uint8Array[] = [];
  const addrSeeks: number[] = [];
  const authReadSizes: number[] = [];
  const openCalls: SerialOptions[] = [];
  let closeCalls = 0;

  let rxController: ReadableStreamDefaultController<Uint8Array> | null = null;
  let readable: ReadableStream<Uint8Array> | null = null;
  let writable: WritableStream<Uint8Array> | null = null;
  let txQueue = new Uint8Array(0);

  let addr = 0;
  let phase: 'handshake' | 'auth_seek' | 'auth_mode' | 'auth_read' | 'auth_trailing' | 'ready' =
    'handshake';
  let authBlockLen = S1812_AUTH_BLOCK_NETWORK;
  let mode: 'none' | 'data' | 'tx' | 'send' = 'none';
  let lastBlock: Uint8Array = new Uint8Array(DATA1812_BLOCK_SIZE);
  let stagedWriteBlock: Uint8Array | null = null;
  let checksumCalls = 0;
  let writeCalls = 0;
  let queryCalls = 0;
  let clockAttempts = 0;
  let readCalls = 0;
  let pollInBlock = 0;
  let clockAccepted = false;

  const state: MockBoardState = {
    handle: null as unknown as MockSerialPortHandle,
    commands,
    receivedData: new Uint8Array(DATA1812_SIZE),
    committedBlocks: 0,
    resets: 0,
    disconnected: false,
    clockPayloads,
    addrSeeks,
    authReadSizes,
  };

  const pushRx = (bytes: number[] | Uint8Array) => {
    if (!rxController) return;
    rxController.enqueue(bytes instanceof Uint8Array ? bytes.slice() : Uint8Array.from(bytes));
  };

  const pushFrame = (seq: number, op: number, payload: number[] | Uint8Array = []) => {
    const out = new Uint8Array(3 + payload.length);
    out[0] = seq;
    out[1] = op;
    out[2] = out.length;
    if (payload.length) out.set(payload, 3);
    pushRx(out);
  };

  const handleFrame = (frame: Uint8Array) => {
    if (frame.length === 3 && frame[0] === 0x0f && frame[1] === 0x0f && frame[2] === 0x0f) {
      state.resets++;
      stagedWriteBlock = null;
      const behavior = cfg.onReset ? cfg.onReset({ resetAttempt: state.resets }) : 'ok';
      if (behavior === 'timeout') return;
      if (behavior === 'bad_len') {
        pushFrame(0x0f, S1812.CHECKSUM, [0x00]);
        return;
      }
      const sum = checksum1812(lastBlock);
      pushFrame(0x0f, S1812.CHECKSUM, [(sum >> 8) & 0xff, sum & 0xff]);
      if (behavior === 'stray_byte') pushRx([0xee]);
      return;
    }

    const seq = must(frame[0]);
    const op = must(frame[1]);
    const payload = frame.subarray(3);
    commands.push({ op, seq, payload: new Uint8Array(payload) });

    if (op === S1812.HANDSHAKE) {
      phase = 'auth_seek';
      pushFrame(
        seq,
        S1812.HANDSHAKE,
        Array.from(boardAscii, (ch) => ch.charCodeAt(0)),
      );
      return;
    }
    if (op === S1812.SET_ADDR) {
      addr = (must(payload[0]) << 8) | must(payload[1]);
      addrSeeks.push(addr);
      if (phase === 'auth_seek' && addr === 0) phase = 'auth_mode';
      pushFrame(seq, S1812.SET_ADDR);
      return;
    }
    if (op === S1812.NETWORK_AUTH) {
      authBlockLen = S1812_AUTH_BLOCK_NETWORK;
      phase = 'auth_read';
      pushFrame(seq, S1812.NETWORK_AUTH);
      return;
    }
    if (op === S1812.SERIAL_AUTH) {
      if (phase === 'auth_mode') {
        authBlockLen = S1812_AUTH_BLOCK_SERIAL;
        phase = 'auth_read';
        pushFrame(seq, S1812.SERIAL_AUTH);
        return;
      }
      phase = 'ready';
      pushFrame(seq, S1812.SERIAL_AUTH);
      return;
    }
    if (op === S1812.RECEIVE_DATA) {
      mode = 'data';
      pushFrame(seq, S1812.RECEIVE_DATA);
      return;
    }
    if (op === S1812.RECEIVE_TX) {
      mode = 'tx';
      pushFrame(seq, S1812.RECEIVE_TX);
      return;
    }
    if (op === S1812.SEND_DATA) {
      mode = 'send';
      pushFrame(seq, S1812.SEND_DATA);
      return;
    }
    if (op === S1812.QUERY_ADDR) {
      queryCalls++;
      const reported = cfg.onQueryAddr
        ? cfg.onQueryAddr({ addr, mode, opCount: queryCalls })
        : addr;
      pushFrame(seq, S1812.QUERY_ADDR, [(reported >> 8) & 0xff, reported & 0xff]);
      return;
    }
    if (op === S1812.READ_BLOCK) {
      readCalls++;
      const fault = cfg.onReadBlock
        ? cfg.onReadBlock({ addr, phase, opCount: readCalls, seq })
        : 'ok';
      if (fault === 'nak') {
        pushFrame(seq, S1812.NAK);
        return;
      }
      if (fault === 'bad_len') {
        pushFrame(seq, S1812.READ_BLOCK, [0x01, 0x02]);
        return;
      }
      const len = phase === 'auth_read' ? authBlockLen : DATA1812_BLOCK_SIZE;
      if (phase === 'auth_read') authReadSizes.push(len);
      const src = mode === 'tx' ? txImage : dataImage;
      const offset = mode === 'tx' ? addr - S1812_TX_BASE_ADDR : addr;
      lastBlock = new Uint8Array(src.subarray(offset, offset + len));
      addr += len;
      if (phase === 'auth_read') phase = 'auth_trailing';
      pushFrame(seq, S1812.READ_BLOCK, lastBlock);
      return;
    }
    if (op === S1812.WRITE_BLOCK) {
      writeCalls++;
      const fault = cfg.onWriteBlock
        ? cfg.onWriteBlock({ addr, opCount: writeCalls, payload })
        : 'ok';
      if (fault === 'nak') {
        pushFrame(seq, S1812.NAK);
        return;
      }
      stagedWriteBlock = new Uint8Array(payload);
      lastBlock = stagedWriteBlock;
      pushFrame(seq, S1812.WRITE_BLOCK);
      return;
    }
    if (op === S1812.CHECKSUM) {
      checksumCalls++;
      const override = cfg.onChecksum
        ? cfg.onChecksum({ addr, opCount: checksumCalls, lastBlock })
        : null;
      const sum = override ?? checksum1812(lastBlock);
      pushFrame(seq, S1812.CHECKSUM, [(sum >> 8) & 0xff, sum & 0xff]);
      return;
    }
    if (op === S1812.COMMIT_BLOCK) {
      assert.ok(stagedWriteBlock, '0x01 commit requires a prior 0x0E block');
      state.receivedData.set(stagedWriteBlock, addr);
      addr += DATA1812_BLOCK_SIZE;
      stagedWriteBlock = null;
      pollInBlock = 0;
      state.committedBlocks++;
      pushFrame(seq, S1812.COMMIT_BLOCK);
      return;
    }
    if (op === S1812.POLL_WRITE) {
      pollInBlock++;
      const busyLimit = cfg.busyPollsPerBlock ?? 0;
      pushFrame(seq, pollInBlock <= busyLimit ? S1812.WRITE_BUSY : S1812.WRITE_DONE);
      return;
    }
    if (op === S1812.TROUBLESHOOTING) {
      pushFrame(seq, S1812.TROUBLESHOOTING, tail);
      return;
    }
    if (op === S1812.SET_CLOCK) {
      clockAttempts++;
      clockPayloads.push(new Uint8Array([op, ...payload]));
      const outcome = cfg.onSetClock
        ? cfg.onSetClock({ payload, attempt: clockAttempts })
        : S1812.CLOCK_ACK;
      const replyOp = typeof outcome === 'number' ? outcome : outcome.replyOp;
      const advanceMs = typeof outcome === 'number' ? 0 : (outcome.advanceMs ?? 0);
      if (advanceMs > 0) cfg.onAdvanceClock?.(advanceMs);
      if (replyOp === S1812.CLOCK_ACK && advanceMs <= 1000) clockAccepted = true;
      pushFrame(seq, replyOp);
      return;
    }
    if (op === S1812.FINALIZE) {
      assert.equal(
        clockAccepted,
        true,
        '0x21 finalize must only be sent AFTER 0x07 Set Clock gets 0x0B',
      );
      pushFrame(seq, S1812.FINALIZE);
      return;
    }
    if (op === S1812.DISCONNECT) {
      state.disconnected = true;
      // Reset session phase so a subsequent verify pull on the same open port starts cleanly.
      phase = 'handshake';
      mode = 'none';
      addr = 0;
      clockAccepted = false;
      dataImage.set(state.receivedData, 0);
    }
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
      txQueue = new Uint8Array(0);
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
          const combined = new Uint8Array(txQueue.length + chunk.length);
          combined.set(txQueue, 0);
          combined.set(chunk, txQueue.length);
          txQueue = combined;
          while (txQueue.length >= 3) {
            const isReset = txQueue[0] === 0x0f && txQueue[1] === 0x0f && txQueue[2] === 0x0f;
            const frameLen = isReset ? 3 : must(txQueue[2]);
            if (txQueue.length < frameLen) break;
            const frame = txQueue.slice(0, frameLen);
            txQueue = txQueue.subarray(frameLen);
            handleFrame(frame);
          }
        },
      });
      return Promise.resolve();
    },
    close() {
      closeCalls++;
      readable = null;
      writable = null;
      rxController = null;
      return Promise.resolve();
    },
    setSignals() {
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

  state.handle = {
    port,
    openCalls,
    get closeCalls() {
      return closeCalls;
    },
  };
  return state;
}

function makePatternBuffer(length: number, seed: number): Uint8Array {
  const buf = new Uint8Array(length);
  for (let i = 0; i < length; i++) buf[i] = (i * 37 + seed) & 0xff;
  return buf;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('encodeFrame1812, checksum1812, and series1812VerifyIgnore match API vectors', () => {
  assert.deepEqual([...encodeFrame1812(1, S1812.HANDSHAKE)], [0x01, 0x17, 0x03]);
  assert.deepEqual(
    [...encodeFrame1812(2, S1812.SET_ADDR, Uint8Array.of(0x33, 0x00))],
    [0x02, 0x09, 0x05, 0x33, 0x00],
  );
  const block64 = new Uint8Array(64).fill(0xab);
  const frame67 = encodeFrame1812(0xfe, S1812.WRITE_BLOCK, block64);
  assert.equal(frame67.length, 67);
  assert.equal(frame67[0], 0xfe);
  assert.equal(frame67[1], 0x0e);
  assert.equal(frame67[2], 0x43);
  assert.equal(checksum1812(block64), (64 * 0xab) & 0xffff);
  assert.deepEqual(series1812VerifyIgnore(), { 'data1812.bin': [[0x17d4, 0x17e9]] });
});

test('encodeClock1812 produces exact 8-byte vectors for hour=0, hour=12, and PM hour', () => {
  assert.deepEqual(
    [...encodeClock1812(new Date(2026, 2, 1, 0, 5, 0))],
    [0x07, 0x00, 0x05, 0x00, 3, 1, 26, 1],
  );
  assert.deepEqual(
    [...encodeClock1812(new Date(2026, 6, 4, 12, 34, 0))],
    [0x07, 0x12, 0x34, 0x01, 7, 4, 26, 7],
  );
  assert.deepEqual(
    [...encodeClock1812(new Date(2026, 11, 19, 15, 59, 0))],
    [0x07, 0x03, 0x59, 0x01, 12, 19, 26, 7],
  );
});

test('handshake1812 over mock SerialPort uses flowControl none (rtscts false), 64 B serial / 72 B network auth blocks, and wire seq >= 2', async () => {
  const serBoard = createMock1812SerialPort({ boardAscii: '1974021AA', masterCode: 7 });
  const serSession = await openWebSerialSession(serBoard.handle.port, {
    baudRate: 19200,
    flowControl: 'none',
    softCloseDelayMs: 0,
  });
  try {
    const info = await handshake1812(await serSession.connect(), {
      masterCode: '0007',
      mode: 'serial',
      timing: FAST,
    });
    assert.deepEqual(info, { boardId: 1974, fwRev: 21, compatSuffix: 'AA' });
  } finally {
    await serSession.closeSession();
  }
  assert.equal(must(serBoard.handle.openCalls[0]).flowControl, 'none');
  assert.deepEqual(serBoard.authReadSizes, [S1812_AUTH_BLOCK_SERIAL]);
  assert.deepEqual(
    serBoard.commands.map((c) => c.op),
    [
      S1812.HANDSHAKE,
      S1812.SET_ADDR,
      S1812.SERIAL_AUTH,
      S1812.READ_BLOCK,
      S1812.CHECKSUM,
      S1812.SERIAL_AUTH,
    ],
  );
  assert.deepEqual(
    serBoard.commands.map((c) => c.seq),
    [2, 3, 4, 5, 6, 7],
  );

  const netBoard = createMock1812SerialPort({ boardAscii: '1971012AA', masterCode: 4321 });
  const netSession = await openWebSerialSession(netBoard.handle.port, {
    baudRate: 19200,
    flowControl: 'none',
    softCloseDelayMs: 0,
  });
  try {
    const info = await handshake1812(await netSession.connect(), {
      masterCode: '4321',
      mode: 'network',
      timing: FAST,
    });
    assert.deepEqual(info, { boardId: 1971, fwRev: 12, compatSuffix: 'AA' });
  } finally {
    await netSession.closeSession();
  }
  assert.deepEqual(netBoard.authReadSizes, [S1812_AUTH_BLOCK_NETWORK]);
  assert.deepEqual(
    netBoard.commands.map((c) => c.op),
    [
      S1812.HANDSHAKE,
      S1812.SET_ADDR,
      S1812.NETWORK_AUTH,
      S1812.READ_BLOCK,
      S1812.CHECKSUM,
      S1812.SERIAL_AUTH,
    ],
  );
});

test('parseHandshake1812 rejects system IDs below 1000 such as 0971 and accepts 1000..9999', () => {
  const mkReply = (ascii: string) => {
    const out = new Uint8Array(12);
    out[0] = 1;
    out[1] = S1812.HANDSHAKE;
    out[2] = 12;
    for (let i = 0; i < ascii.length; i++) out[3 + i] = ascii.charCodeAt(i);
    return out;
  };
  assert.throws(() => parseHandshake1812(mkReply('0971015AA')), /Invalid 1812 system ID "0971"/);
  assert.deepEqual(parseHandshake1812(mkReply('1000015AA')), {
    boardId: 1000,
    fwRev: 15,
    compatSuffix: 'AA',
  });
  assert.deepEqual(parseHandshake1812(mkReply('1971015AA')), {
    boardId: 1971,
    fwRev: 15,
    compatSuffix: 'AA',
  });
});

test('pullResidents1812 and pullTransactions1812 over SerialPort return 6,144 B (+ 0x19 tail) and 6,528 B with 0x07 -> 0x21 -> 0x0C', async () => {
  const image = makePatternBuffer(DATA1812_SIZE, 11);
  image[0] = 0xd2;
  image[1] = 0x04;
  const tail = makePatternBuffer(TROUBLESHOOTING_SIZE, 99);
  const resBoard = createMock1812SerialPort({ dataImage: image, tail, masterCode: 1234 });
  const resSession = await openWebSerialSession(resBoard.handle.port, {
    baudRate: 19200,
    flowControl: 'none',
    softCloseDelayMs: 0,
  });
  const pulled = await pullResidents1812(resSession.connect, {
    masterCode: '1234',
    mode: 'serial',
    timing: FAST,
    now: () => new Date(2026, 11, 19, 10, 30, 0),
  }).finally(() => resSession.closeSession());

  assert.equal(pulled.data.length, DATA1812_SIZE);
  const expected = new Uint8Array(image);
  expected.set(tail, TROUBLESHOOTING_OFFSET);
  assert.deepEqual(pulled.data, expected);
  assert.equal(resBoard.disconnected, true);

  const txImage = makePatternBuffer(S1812_TX_SIZE, 77);
  const txBoard = createMock1812SerialPort({ txImage, masterCode: 1234 });
  const txSession = await openWebSerialSession(txBoard.handle.port, {
    baudRate: 19200,
    flowControl: 'none',
    softCloseDelayMs: 0,
  });
  const txPulled = await pullTransactions1812(txSession.connect, {
    masterCode: '1234',
    mode: 'serial',
    timing: FAST,
  }).finally(() => txSession.closeSession());

  assert.equal(txPulled.data.length, S1812_TX_SIZE);
  assert.deepEqual(txPulled.data, txImage);
  assert.ok(txBoard.addrSeeks.includes(S1812_TX_BASE_ADDR));
  assert.equal(txBoard.disconnected, true);
});

test('10-block rewind, 6-/2-block end rewind, [0F,0F,0F] resync, checksum skip, and seq wrap 0xFF -> 2', async () => {
  const image = makePatternBuffer(DATA1812_SIZE, 5);
  image[0] = 0xd2;
  image[1] = 0x04;
  let dropped10Once = false;
  let droppedEndOnce = false;
  const pullBoard = createMock1812SerialPort({
    dataImage: image,
    masterCode: 1234,
    onQueryAddr: ({ addr }) => {
      if (!dropped10Once && addr === 10 * DATA1812_BLOCK_SIZE) {
        dropped10Once = true;
        return addr - DATA1812_BLOCK_SIZE;
      }
      if (!droppedEndOnce && addr === DATA1812_SIZE) {
        droppedEndOnce = true;
        return DATA1812_SIZE - DATA1812_BLOCK_SIZE;
      }
      return addr;
    },
  });
  const pullSession = await openWebSerialSession(pullBoard.handle.port, {
    baudRate: 19200,
    flowControl: 'none',
    softCloseDelayMs: 0,
  });
  await pullResidents1812(pullSession.connect, {
    masterCode: '1234',
    mode: 'serial',
    timing: FAST,
  }).finally(() => pullSession.closeSession());
  assert.equal(dropped10Once, true);
  assert.equal(droppedEndOnce, true);
  assert.ok(pullBoard.addrSeeks.includes(0x0000));
  assert.ok(pullBoard.addrSeeks.includes(90 * DATA1812_BLOCK_SIZE));

  const txImage = makePatternBuffer(S1812_TX_SIZE, 44);
  let txEndMissed = false;
  const txBoard = createMock1812SerialPort({
    txImage,
    masterCode: 1234,
    onQueryAddr: ({ addr }) => {
      if (!txEndMissed && addr === S1812_TX_END_ADDR) {
        txEndMissed = true;
        return S1812_TX_END_ADDR - DATA1812_BLOCK_SIZE;
      }
      return addr;
    },
  });
  const txSession = await openWebSerialSession(txBoard.handle.port, {
    baudRate: 19200,
    flowControl: 'none',
    softCloseDelayMs: 0,
  });
  await pullTransactions1812(txSession.connect, {
    masterCode: '1234',
    mode: 'serial',
    timing: FAST,
  }).finally(() => txSession.closeSession());
  assert.equal(txEndMissed, true);
  assert.ok(txBoard.addrSeeks.includes(S1812_TX_BASE_ADDR + 100 * DATA1812_BLOCK_SIZE));

  const sendImage = makePatternBuffer(DATA1812_SIZE, 23);
  sendImage[0] = 0xd2;
  sendImage[1] = 0x04;
  let injectedBadSum = false;
  const sendBoard = createMock1812SerialPort({
    masterCode: 1234,
    busyPollsPerBlock: 2,
    onChecksum: ({ opCount }) => {
      if (!injectedBadSum && opCount === 12) {
        injectedBadSum = true;
        return 0xbeef;
      }
      return null;
    },
    onReset: ({ resetAttempt }) => (resetAttempt === 1 ? 'bad_len' : 'stray_byte'),
  });
  const sendSession = await openWebSerialSession(sendBoard.handle.port, {
    baudRate: 19200,
    flowControl: 'none',
    softCloseDelayMs: 0,
  });
  const sent = await sendResidents1812(sendSession.connect, sendImage, {
    masterCode: '1234',
    mode: 'serial',
    timing: FAST,
  }).finally(() => sendSession.closeSession());

  assert.equal(sent.outcome, 'sent');
  assert.equal(sendBoard.committedBlocks, 96);
  assert.deepEqual(sendBoard.receivedData, sendImage);
  assert.ok(sendBoard.resets >= 2);
  const seqs = sendBoard.commands.map((c) => c.seq);
  const ffIdx = seqs.indexOf(0xff);
  assert.ok(ffIdx > 0, 'full send must reach wire seq 0xFF');
  assert.equal(seqs[ffIdx + 1], 2, 'wire seq must wrap 0xFF -> 2');
});

test('0x07 Set Clock retries on non-0x0B and late 0x0B, and AbortSignal cancels cleanly', async () => {
  let attempts = 0;
  let fakeNow = 1_700_000_000_000;
  let fakePerf = 1_000;
  const origDateNow = Date.now;
  const origPerfNow = performance.now.bind(performance);
  Date.now = () => fakeNow;
  performance.now = () => fakePerf;
  try {
    const board = createMock1812SerialPort({
      masterCode: 1234,
      onAdvanceClock: (ms) => {
        fakeNow += ms;
        fakePerf += ms;
      },
      onSetClock: ({ attempt }) => {
        attempts = attempt;
        if (attempt === 1) return { replyOp: S1812.CLOCK_ACK, advanceMs: 1100 };
        if (attempt === 2) return 0x15;
        return { replyOp: S1812.CLOCK_ACK, advanceMs: 10 };
      },
    });
    const session = await openWebSerialSession(board.handle.port, {
      baudRate: 19200,
      flowControl: 'none',
      softCloseDelayMs: 0,
    });
    await pullTransactions1812(session.connect, {
      masterCode: '1234',
      mode: 'serial',
      timing: { ...FAST, frameTimeoutMs: 2000, clockTimeoutMs: 1000 },
    }).finally(() => session.closeSession());
    assert.equal(attempts, 3);
    assert.equal(board.commands.filter((c) => c.op === S1812.FINALIZE).length, 1);
  } finally {
    Date.now = origDateNow;
    performance.now = origPerfNow;
  }

  const controller = new AbortController();
  const abortBoard = createMock1812SerialPort({
    masterCode: 1234,
    onReadBlock: ({ opCount }) => {
      if (opCount === 5) controller.abort();
      return 'ok';
    },
  });
  const abortSession = await openWebSerialSession(abortBoard.handle.port, {
    baudRate: 19200,
    flowControl: 'none',
    signal: controller.signal,
    softCloseDelayMs: 0,
  });
  await assert.rejects(
    pullResidents1812(abortSession.connect, {
      masterCode: '1234',
      mode: 'serial',
      timing: FAST,
      signal: controller.signal,
    }),
    (err: unknown) =>
      (err instanceof Series1812Error && !err.retryable && /abort/i.test(err.message)) ||
      (err instanceof Error && /Operation cancelled/i.test(err.message)),
  );
  await abortSession.closeSession();
});

test('runWebSerialPull and runWebSerialSend dispatch on begin.systemFamily === series1812 honoring the supplied flowControl and sending boardInfo', async () => {
  const image = makePatternBuffer(DATA1812_SIZE, 31);
  image[0] = 0xd2;
  image[1] = 0x04;
  const origFetch = globalThis.fetch;
  const origTimeout = AbortSignal.timeout.bind(AbortSignal);
  const timeouts: number[] = [];
  const calls: Array<{
    method: string;
    url: string;
    body: Record<string, unknown>;
    timeoutMs: number | undefined;
  }> = [];

  AbortSignal.timeout = (ms: number) => {
    timeouts.push(ms);
    return origTimeout(ms);
  };
  globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    calls.push({ method, url, body, timeoutMs: timeouts.at(-1) });

    if (url.endsWith('/local-sync/begin')) {
      const what = String(body.what);
      return Promise.resolve(
        jsonResponse({
          leaseId: `lease-${what}`,
          what,
          systemFamily: 'series1812',
          imageSizeBytes: DATA1812_SIZE,
          expiresAt: '2026-12-19T12:00:00.000Z',
          masterCode: '1234',
          serialBaud: 19200,
          ...(what === 'send'
            ? {
                sendImageB64: Buffer.from(image).toString('base64'),
                changedBlocks: { 'data1812.bin': [0, 1] },
              }
            : {}),
        }),
      );
    }
    if (url.endsWith('/heartbeat')) return Promise.resolve(jsonResponse({ ok: true }));
    if (url.endsWith('/complete'))
      return Promise.resolve(jsonResponse({ ok: true, summary: 'Synced 1812', log: [] }));
    return Promise.resolve(jsonResponse({ ok: true }));
  };

  try {
    const pullBoard = createMock1812SerialPort({ dataImage: image, masterCode: 1234 });
    const pullReply = await runWebSerialPull('5551234567', 'residents', {
      port: pullBoard.handle.port,
      baudRate: 19200,
      flowControl: 'none', // 1812 default (rtscts false); loadWebSerialPrefs supplies it
      timing1812: FAST,
    });
    assert.equal(pullReply.ok, true);
    assert.equal(must(pullBoard.handle.openCalls[0]).flowControl, 'none');
    const pullComplete = must(calls.find((c) => c.url.endsWith('/lease-residents/complete')));
    assert.equal(base64ToBytes(String(pullComplete.body.imageB64)).length, DATA1812_SIZE);
    assert.deepEqual(pullComplete.body.boardInfo, { boardId: 1971, fwRev: 15, compatSuffix: 'AA' });

    const sendBoard = createMock1812SerialPort({ masterCode: 1234 });
    const sendReply = await runWebSerialSend('5551234567', {
      port: sendBoard.handle.port,
      baudRate: 19200,
      flowControl: 'none',
      timing1812: FAST,
      expectedDiffHash: 'a'.repeat(64),
    });
    assert.equal(sendReply.ok, true);
    assert.equal(must(sendBoard.handle.openCalls[0]).flowControl, 'none');
    const sendComplete = must(calls.find((c) => c.url.endsWith('/lease-send/complete')));
    assert.equal(sendComplete.body.sendOutcome, 'sent');
    assert.equal(base64ToBytes(String(sendComplete.body.verifiedImageB64)).length, DATA1812_SIZE);
    assert.deepEqual(sendComplete.body.boardInfo, { boardId: 1971, fwRev: 15, compatSuffix: 'AA' });
    assert.equal(sendComplete.body.firmware, undefined);

    const pullBegin = must(
      calls.find((c) => c.url.endsWith('/local-sync/begin') && c.body.what === 'residents'),
    );
    const sendBegin = must(
      calls.find((c) => c.url.endsWith('/local-sync/begin') && c.body.what === 'send'),
    );
    assert.equal(pullBegin.timeoutMs, DEFAULT_REQUEST_TIMEOUT_MS);
    assert.equal(pullComplete.timeoutMs, TRANSFER_TIMEOUT_MS);
    assert.equal(sendBegin.timeoutMs, TRANSFER_TIMEOUT_MS);
    assert.equal(sendComplete.timeoutMs, TRANSFER_TIMEOUT_MS);

    assert.equal(loadWebSerialPrefs('5550000000', 19200, 'series1812').flowControl, 'none');
    assert.equal(loadWebSerialPrefs('5550000000', 19200, 'series30').flowControl, 'hardware');
  } finally {
    AbortSignal.timeout = origTimeout;
    globalThis.fetch = origFetch;
  }
});

test('runWebSerialLoginVerify pulls 6144-byte data1812.bin with flowControl none and sends boardInfo for series1812', async () => {
  const image = makePatternBuffer(DATA1812_SIZE, 47);
  image[0] = 0xd2;
  image[1] = 0x04;
  const origFetch = globalThis.fetch;
  const calls: Array<{ method: string; url: string; body: Record<string, unknown> }> = [];

  globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    calls.push({ method, url, body });
    return Promise.resolve(jsonResponse({ ok: true, changed: true, checking: false }));
  };

  try {
    const board = createMock1812SerialPort({ dataImage: image, masterCode: 1234 });
    const reply = await runWebSerialLoginVerify('5551234567', {
      port: board.handle.port,
      baudRate: 19200,
      flowControl: 'none',
      masterCode: '1234',
      systemFamily: 'series1812',
      timing1812: FAST,
    });
    assert.equal(reply.changed, true);
    assert.equal(must(board.handle.openCalls[0]).flowControl, 'none');
    const verifyCall = calls.find(
      (c) => c.method === 'POST' && c.url.endsWith('/login/local-serial'),
    );
    assert.ok(verifyCall, 'expected POST /login/local-serial');
    assert.equal(verifyCall.body.masterCode, '1234');
    assert.equal(verifyCall.body.serialBaud, 19200);
    assert.equal(base64ToBytes(String(verifyCall.body.verifiedImageB64)).length, DATA1812_SIZE);
    assert.deepEqual(verifyCall.body.boardInfo, { boardId: 1971, fwRev: 15, compatSuffix: 'AA' });
  } finally {
    globalThis.fetch = origFetch;
  }
});
