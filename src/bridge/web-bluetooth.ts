/**
 * @module web/ui/bridge/web-bluetooth
 *
 * W3C Web Bluetooth provisioning carrier for `p4-wifi6` / `p4-nano` ESP32-P4 Serial Bridge (`PC-2`, `CP-2`, `CP-3`).
 */
import {
  BridgeProvisioningError,
  encodeConfigureRequest,
  encodeIdentifyRequest,
  encodeInfoRequest,
  MAX_NDJSON_LINE_BYTES,
  NdjsonReassembler,
  parseBridgeInfoResponse,
  parseConfigureResponse,
  parseOkResponse,
  type BridgeConfigurePayload,
  type BridgeConfigureResponse,
  type BridgeProvisionInfo,
} from './provisioning.ts';
import { sha256Hex } from '../lib/shared.ts';
import { createSec2ClientHandshake, type Sec2Cipher } from './sec2.ts';

export const BRIDGE_BLE_NAME_PREFIX = 'DKS-Bridge-';
export const BRIDGE_BLE_SERVICE_UUID = 'd9a40000-7b3c-4f2e-9a1d-6c8e5f102b00';
export const BRIDGE_BLE_INFO_CHAR_UUID = 'd9a40001-7b3c-4f2e-9a1d-6c8e5f102b00';
export const BRIDGE_BLE_CONTROL_CHAR_UUID = 'd9a40002-7b3c-4f2e-9a1d-6c8e5f102b00';
export const BRIDGE_BLE_OTA_CHAR_UUID = 'd9a40003-7b3c-4f2e-9a1d-6c8e5f102b00';
const BLE_PLAIN_CHUNK_BYTES = 20;
export const BLE_CHAN_SEC2_SESSION = 0x01;
export const BLE_CHAN_SEC2_CMD = 0x02;
const BLE_SEC2_MAX_FRAME_BYTES = 2048;
export const BLE_OTA_WINDOW_BYTES = 16384;
const BLE_OTA_MAX_CHUNK_BYTES = 496;
const BLE_OTA_ACK_TIMEOUT_MS = 10000;
const DEFAULT_BLE_COMMAND_TIMEOUT_MS = 8000;

const te = new TextEncoder();
const td = new TextDecoder();

export const BLE_PAIRING_ERROR_MESSAGE =
  'The bridge needs a secure Bluetooth connection. Accept the pairing request, or try again.';

/** Whether the browser supports Web Bluetooth in the current secure context. */
export function isWebBluetoothSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'bluetooth' in navigator &&
    navigator.bluetooth !== null &&
    navigator.bluetooth !== undefined &&
    (typeof window === 'undefined' || window.isSecureContext)
  );
}

/**
 * Prompts the user to select a `DKS-Bridge-*` Bluetooth device (`CP-2`).
 * Must be called synchronously inside a user click gesture (no `await` before `requestDevice()`).
 */
export function requestBridgeBluetoothDevice(): Promise<BluetoothDevice> {
  if (!isWebBluetoothSupported() || !navigator.bluetooth) {
    return Promise.reject(
      new Error(
        'Web Bluetooth is not supported in this browser. Use Chrome or Edge on desktop or Android over HTTPS.',
      ),
    );
  }
  return navigator.bluetooth.requestDevice({
    filters: [{ namePrefix: BRIDGE_BLE_NAME_PREFIX }],
    optionalServices: [BRIDGE_BLE_SERVICE_UUID],
  });
}

/**
 * Splits an NDJSON payload into `<= maxChunkBytes` (default 20-byte) chunks for BLE GATT writes,
 * ensuring the final chunk ends with `\n`.
 */
export function chunkBlePlainWrite(
  payload: string | Uint8Array,
  maxChunkBytes = BLE_PLAIN_CHUNK_BYTES,
): Uint8Array[] {
  if (maxChunkBytes < 1) {
    throw new RangeError('maxChunkBytes must be at least 1');
  }
  const raw = typeof payload === 'string' ? te.encode(payload) : payload;
  let bytes: Uint8Array;
  if (raw.byteLength === 0 || raw[raw.byteLength - 1] !== 0x0a) {
    bytes = new Uint8Array(raw.byteLength + 1);
    bytes.set(raw, 0);
    bytes[raw.byteLength] = 0x0a;
  } else {
    bytes = raw;
  }

  return chunkBleBytes(bytes, maxChunkBytes);
}

function isPairingError(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name ?? '';
  return name === 'NotAllowedError' || name === 'SecurityError';
}

async function writeCharacteristicChunk(
  char: BluetoothRemoteGATTCharacteristic,
  chunk: Uint8Array,
): Promise<void> {
  const copy = new Uint8Array(chunk);
  if (char.writeValueWithResponse) {
    await char.writeValueWithResponse(copy);
  } else {
    await char.writeValue(copy);
  }
}

async function writeOtaCharacteristicPacket(
  char: BluetoothRemoteGATTCharacteristic,
  packet: Uint8Array,
): Promise<void> {
  const copy = new Uint8Array(packet);
  if (char.writeValueWithoutResponse) {
    try {
      await char.writeValueWithoutResponse(copy);
      return;
    } catch (err) {
      const name = (err as { name?: string } | null)?.name ?? '';
      if (name !== 'NotSupportedError') throw err;
    }
  }
  if (char.writeValueWithResponse) {
    await char.writeValueWithResponse(copy);
  } else {
    await char.writeValue(copy);
  }
}

export function encodeBleOtaPacket(offset: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + payload.byteLength);
  out[0] = offset & 0xff;
  out[1] = (offset >>> 8) & 0xff;
  out[2] = (offset >>> 16) & 0xff;
  out[3] = (offset >>> 24) & 0xff;
  out.set(payload, 4);
  return out;
}

export function encodeBleSec2Frame(channel: number, payload: Uint8Array): Uint8Array {
  if (channel !== BLE_CHAN_SEC2_SESSION && channel !== BLE_CHAN_SEC2_CMD) {
    throw new RangeError(`Invalid BLE Sec2 channel: ${channel}`);
  }
  if (3 + payload.byteLength > BLE_SEC2_MAX_FRAME_BYTES) {
    throw new RangeError('BLE Sec2 frame exceeds BLE_SEC2_MAX_FRAME_BYTES');
  }
  const out = new Uint8Array(3 + payload.byteLength);
  out[0] = channel;
  out[1] = (payload.byteLength >>> 8) & 0xff;
  out[2] = payload.byteLength & 0xff;
  out.set(payload, 3);
  return out;
}

export function chunkBleBytes(
  bytes: Uint8Array,
  maxChunkBytes = BLE_PLAIN_CHUNK_BYTES,
): Uint8Array[] {
  if (maxChunkBytes < 1) {
    throw new RangeError('maxChunkBytes must be at least 1');
  }
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += maxChunkBytes) {
    chunks.push(bytes.subarray(offset, Math.min(offset + maxChunkBytes, bytes.byteLength)));
  }
  return chunks;
}

export interface BleSec2Frame {
  channel: number;
  payload: Uint8Array;
}

export class BleSec2FrameReassembler {
  private buf = new Uint8Array(0);

  get isEmpty(): boolean {
    return this.buf.byteLength === 0;
  }

  reset(): void {
    this.buf = new Uint8Array(0);
  }

  push(chunk: Uint8Array): BleSec2Frame[] {
    if (chunk.byteLength === 0) return [];
    const next = new Uint8Array(this.buf.byteLength + chunk.byteLength);
    next.set(this.buf, 0);
    next.set(chunk, this.buf.byteLength);
    this.buf = next;

    const frames: BleSec2Frame[] = [];
    while (this.buf.byteLength >= 3) {
      const channel = this.buf[0];
      const hi = this.buf[1];
      const lo = this.buf[2];
      if (
        (channel !== BLE_CHAN_SEC2_SESSION && channel !== BLE_CHAN_SEC2_CMD) ||
        hi === undefined ||
        lo === undefined
      ) {
        this.reset();
        throw new BridgeProvisioningError('sec2_invalid_payload');
      }
      const len = ((hi << 8) | lo) >>> 0;
      if (len === 0 || 3 + len > BLE_SEC2_MAX_FRAME_BYTES) {
        this.reset();
        throw new BridgeProvisioningError('sec2_invalid_payload');
      }
      if (this.buf.byteLength < 3 + len) break;
      frames.push({ channel, payload: this.buf.slice(3, 3 + len) });
      this.buf = this.buf.slice(3 + len);
    }
    return frames;
  }
}

export interface BleOtaProgress {
  bytes: number;
  total: number;
  percent: number;
  kbps: number;
}

export interface BridgeBluetoothOptions {
  commandTimeoutMs?: number;
  chunkBytes?: number;
}

export interface BridgeBluetoothSession {
  readonly device: BluetoothDevice;
  readonly info: BridgeProvisionInfo;
  readonly sec2Required: boolean;
  readonly sec2Authenticated: boolean;
  authenticateSec2(username: string, password: string): Promise<void>;
  readInfo(): Promise<BridgeProvisionInfo>;
  configure(payload: BridgeConfigurePayload): Promise<BridgeConfigureResponse>;
  identify(seconds?: number): Promise<{ ok: true }>;
  flashOta(
    bytes: Uint8Array,
    boardVariant: string,
    onProgress?: (p: BleOtaProgress) => void,
    opts?: { signal?: AbortSignal },
  ): Promise<void>;
  abortOta(): Promise<{ ok: true }>;
  close(): Promise<void>;
}

export type WebBluetoothBridgeClient = BridgeBluetoothSession;

/**
 * Connects to a `DKS-Bridge-*` BLE device, subscribes to Control notifications, reads `info`
 * (via Info characteristic when present or plain Control `info` when unlinked), and supports
 * both plain NDJSON provisioning (`!sec2Required`) and Protocomm Security 2 (`sec2Required`).
 */
export async function connectBridgeBluetooth(
  device: BluetoothDevice,
  opts: BridgeBluetoothOptions = {},
): Promise<BridgeBluetoothSession> {
  if (!device.gatt) {
    throw new Error('Selected Bluetooth device does not expose a GATT server.');
  }
  const commandTimeoutMs = opts.commandTimeoutMs ?? DEFAULT_BLE_COMMAND_TIMEOUT_MS;
  const chunkBytes = opts.chunkBytes ?? BLE_PLAIN_CHUNK_BYTES;

  if (device.gatt.connected) {
    try {
      device.gatt.disconnect();
    } catch {
      /* ignore */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  let gatt: BluetoothRemoteGATTServer;
  try {
    gatt = await device.gatt.connect();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/already in progress/i.test(msg)) {
      try {
        device.gatt.disconnect();
      } catch {
        /* ignore */
      }
      await new Promise((r) => setTimeout(r, 400));
      gatt = await device.gatt.connect();
    } else {
      throw err;
    }
  }
  let controlChar: BluetoothRemoteGATTCharacteristic;
  let infoChar: BluetoothRemoteGATTCharacteristic | null = null;
  let otaChar: BluetoothRemoteGATTCharacteristic | null = null;
  try {
    const service = await gatt.getPrimaryService(BRIDGE_BLE_SERVICE_UUID);
    controlChar = await service.getCharacteristic(BRIDGE_BLE_CONTROL_CHAR_UUID);
    try {
      infoChar = await service.getCharacteristic(BRIDGE_BLE_INFO_CHAR_UUID);
    } catch {
      infoChar = null;
    }
    try {
      otaChar = await service.getCharacteristic(BRIDGE_BLE_OTA_CHAR_UUID);
    } catch {
      otaChar = null;
    }
  } catch (err) {
    try {
      gatt.disconnect();
    } catch {
      /* ignore */
    }
    throw err;
  }

  let closed = false;
  let inFlight = false;
  let sec2Cipher: Sec2Cipher | null = null;
  let notifyMode: 'plain' | 'sec2' = 'plain';
  let sec2Tail: Promise<void> = Promise.resolve();

  const withSec2Lock = async <T>(fn: () => Promise<T>): Promise<T> => {
    const prev = sec2Tail;
    let release = () => {};
    sec2Tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      if (closed) throw new Error('Bluetooth session is closed.');
      return await fn();
    } finally {
      release();
    }
  };

  const reassembler = new NdjsonReassembler(MAX_NDJSON_LINE_BYTES);
  const lineQueue: string[] = [];
  let lineWaiter: { resolve: (line: string) => void; reject: (err: Error) => void } | null = null;

  const frameReassembler = new BleSec2FrameReassembler();
  const frameQueue: BleSec2Frame[] = [];
  let frameWaiter: { resolve: (frame: BleSec2Frame) => void; reject: (err: Error) => void } | null =
    null;

  interface BleOtaAck {
    ok: boolean;
    offset?: number;
    error?: string;
    expectedOffset?: number;
  }
  const otaAckQueue: BleOtaAck[] = [];
  let otaAckWaiter: { resolve: (ack: BleOtaAck) => void; reject: (err: Error) => void } | null =
    null;
  let otaInProgress = false;
  let otaAborted = false;

  const failWaiter = (err: Error) => {
    if (lineWaiter) {
      const current = lineWaiter;
      lineWaiter = null;
      current.reject(err);
    }
    if (frameWaiter) {
      const current = frameWaiter;
      frameWaiter = null;
      current.reject(err);
    }
    if (otaAckWaiter) {
      const current = otaAckWaiter;
      otaAckWaiter = null;
      current.reject(err);
    }
  };

  const onNotification = (event: Event) => {
    const target = event.target as BluetoothRemoteGATTCharacteristic | null;
    const view = target?.value ?? controlChar.value;
    if (!view) return;
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    try {
      if (notifyMode === 'sec2') {
        // If device sends plain JSON error (starts with '{'), surface it cleanly
        if (frameReassembler.isEmpty && bytes[0] === 0x7b) {
          const text = td.decode(bytes).trim();
          let plainError: string | null = null;
          try {
            const parsed = JSON.parse(text) as { ok?: boolean; error?: string };
            plainError = parsed.ok === false && parsed.error ? parsed.error : null;
          } catch {
            /* fall through to frame parser */
          }
          if (plainError) {
            failWaiter(new BridgeProvisioningError(plainError));
            return;
          }
        }
        for (const frame of frameReassembler.push(bytes)) {
          if (!frameWaiter) {
            frameQueue.push(frame);
            continue;
          }
          const current = frameWaiter;
          frameWaiter = null;
          current.resolve(frame);
        }
        return;
      }

      const lines = reassembler.push(bytes);
      for (const line of lines) {
        if (lineWaiter) {
          const current = lineWaiter;
          lineWaiter = null;
          current.resolve(line);
        } else {
          lineQueue.push(line);
        }
      }
    } catch (err) {
      failWaiter(err instanceof Error ? err : new Error(String(err)));
    }
  };

  const detachListeners = () => {
    controlChar.removeEventListener('characteristicvaluechanged', onNotification);
    device.removeEventListener('gattserverdisconnected', onDisconnected);
  };

  const onDisconnected = () => {
    closed = true;
    sec2Cipher?.close();
    sec2Cipher = null;
    detachListeners();
    failWaiter(new Error('Bluetooth connection to bridge was lost.'));
  };

  controlChar.addEventListener('characteristicvaluechanged', onNotification);
  device.addEventListener('gattserverdisconnected', onDisconnected);

  try {
    await controlChar.startNotifications();
  } catch (err) {
    detachListeners();
    try {
      gatt.disconnect();
    } catch {
      /* ignore */
    }
    throw err;
  }

  function nextLine(timeoutMs: number): Promise<string> {
    const queued = lineQueue.shift();
    if (queued !== undefined) {
      return Promise.resolve(queued);
    }
    if (closed) {
      return Promise.reject(new Error('Bluetooth session is closed.'));
    }
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (lineWaiter) lineWaiter = null;
        reject(new Error(`Bluetooth command timed out after ${timeoutMs} ms.`));
      }, timeoutMs);
      lineWaiter = {
        resolve: (line: string) => {
          clearTimeout(timer);
          resolve(line);
        },
        reject: (err: Error) => {
          clearTimeout(timer);
          reject(err);
        },
      };
    });
  }

  function nextFrame(timeoutMs: number): Promise<BleSec2Frame> {
    const queued = frameQueue.shift();
    if (queued !== undefined) {
      return Promise.resolve(queued);
    }
    if (closed) {
      return Promise.reject(new Error('Bluetooth session is closed.'));
    }
    return new Promise<BleSec2Frame>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (frameWaiter) frameWaiter = null;
        reject(new Error(`Bluetooth Security 2 command timed out after ${timeoutMs} ms.`));
      }, timeoutMs);
      frameWaiter = {
        resolve: (frame: BleSec2Frame) => {
          clearTimeout(timer);
          resolve(frame);
        },
        reject: (err: Error) => {
          clearTimeout(timer);
          reject(err);
        },
      };
    });
  }

  async function writeChunks(chunks: Uint8Array[]): Promise<void> {
    for (const chunk of chunks) {
      try {
        await writeCharacteristicChunk(controlChar, chunk);
      } catch (err) {
        if (isPairingError(err)) {
          throw new Error(BLE_PAIRING_ERROR_MESSAGE, { cause: err });
        }
        throw err;
      }
    }
  }

  async function writeBytes(bytes: Uint8Array): Promise<void> {
    await writeChunks(chunkBleBytes(bytes, chunkBytes));
  }

  async function sendPlainNdjson(ndjson: string): Promise<unknown> {
    if (closed) throw new Error('Bluetooth session is closed.');
    if (inFlight) throw new BridgeProvisioningError('busy');
    inFlight = true;
    notifyMode = 'plain';
    lineQueue.length = 0;
    reassembler.reset();

    try {
      await writeChunks(chunkBlePlainWrite(ndjson, chunkBytes));
      const line = await nextLine(commandTimeoutMs);
      try {
        return JSON.parse(line);
      } catch {
        throw new BridgeProvisioningError('invalid_json');
      }
    } finally {
      inFlight = false;
    }
  }

  function resetSec2Cipher(): void {
    sec2Cipher?.close();
    sec2Cipher = null;
  }

  function maybeThrowSec2JsonError(payload: Uint8Array): void {
    if (payload.byteLength > 0 && payload[0] === 0x7b) {
      try {
        const parsed = JSON.parse(td.decode(payload)) as { ok?: boolean; error?: string };
        if (parsed.ok === false && parsed.error) {
          if (
            parsed.error === 'sec2_session_expired' ||
            parsed.error === 'sec2_auth_failed' ||
            parsed.error === 'sec2_invalid_payload'
          ) {
            resetSec2Cipher();
          }
          throw new BridgeProvisioningError(parsed.error);
        }
      } catch (err) {
        if (err instanceof BridgeProvisioningError) throw err;
      }
    }
  }

  async function sendSec2Frame(channel: number, payload: Uint8Array): Promise<Uint8Array> {
    if (closed) throw new Error('Bluetooth session is closed.');
    if (inFlight) throw new BridgeProvisioningError('busy');
    inFlight = true;
    notifyMode = 'sec2';
    frameQueue.length = 0;
    frameReassembler.reset();

    try {
      await writeBytes(encodeBleSec2Frame(channel, payload));
      const reply = await nextFrame(commandTimeoutMs);
      if (reply.channel !== channel) {
        resetSec2Cipher();
        throw new BridgeProvisioningError('sec2_invalid_payload');
      }
      maybeThrowSec2JsonError(reply.payload);
      return reply.payload;
    } catch (err) {
      if (err instanceof BridgeProvisioningError && err.code === 'sec2_invalid_payload') {
        resetSec2Cipher();
      } else if (!(err instanceof BridgeProvisioningError)) {
        resetSec2Cipher();
      }
      throw err;
    } finally {
      inFlight = false;
    }
  }

  async function sendSec2Ndjson(ndjson: string): Promise<unknown> {
    return withSec2Lock(async () => {
      if (closed) throw new Error('Bluetooth session is closed.');
      if (inFlight) throw new BridgeProvisioningError('busy');
      const cipher = sec2Cipher;
      if (!cipher) {
        throw new BridgeProvisioningError('auth_required');
      }
      const clean = ndjson.endsWith('\n') ? ndjson.slice(0, -1) : ndjson;
      try {
        const ct = await cipher.encrypt(te.encode(clean));
        if (closed || sec2Cipher !== cipher) throw new Error('Bluetooth session is closed.');
        const replyCt = await sendSec2Frame(BLE_CHAN_SEC2_CMD, ct);
        if (closed || sec2Cipher !== cipher) throw new Error('Bluetooth session is closed.');
        const pt = await cipher.decrypt(replyCt);
        try {
          const parsed: unknown = JSON.parse(td.decode(pt));
          return parsed;
        } catch {
          throw new BridgeProvisioningError('invalid_json');
        }
      } catch (err) {
        if (!(err instanceof BridgeProvisioningError && err.code === 'invalid_json')) {
          resetSec2Cipher();
        }
        throw err;
      }
    });
  }

  async function readInfoFromGatt(): Promise<BridgeProvisionInfo> {
    if (infoChar) {
      try {
        const view = await infoChar.readValue();
        const text = td.decode(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
        return parseBridgeInfoResponse(JSON.parse(text));
      } catch {
        // Fall through to plain Control `info` when Info char is absent or unreadable
      }
    }
    return parseBridgeInfoResponse(await sendPlainNdjson(encodeInfoRequest()));
  }

  const close = async (): Promise<void> => {
    detachListeners();
    sec2Cipher?.close();
    sec2Cipher = null;
    if (closed) return;
    closed = true;
    failWaiter(new Error('Bluetooth session closed.'));
    try {
      await controlChar.stopNotifications();
    } catch {
      /* ignore */
    }
    try {
      gatt.disconnect();
    } catch {
      /* ignore */
    }
  };

  // Normalize BLE-only so linked bridges always expose sec2Required=true without affecting USB parsing.
  const normalizeBleInfo = (info: BridgeProvisionInfo): BridgeProvisionInfo =>
    info.sec2Required || !info.linked ? info : { ...info, sec2Required: true };

  let currentInfo: BridgeProvisionInfo;
  try {
    currentInfo = normalizeBleInfo(await readInfoFromGatt());
  } catch (err) {
    await close();
    throw err;
  }

  const authenticateSec2 = async (username: string, password: string): Promise<void> =>
    withSec2Lock(async () => {
      const hs = createSec2ClientHandshake(username, password);
      try {
        const resp0 = await sendSec2Frame(BLE_CHAN_SEC2_SESSION, hs.buildCmd0());
        if (closed) throw new Error('Bluetooth session is closed.');
        const cmd1 = await hs.processResp0(resp0);
        if (closed) throw new Error('Bluetooth session is closed.');
        const resp1 = await sendSec2Frame(BLE_CHAN_SEC2_SESSION, cmd1);
        if (closed) throw new Error('Bluetooth session is closed.');
        const cipher = hs.processResp1(resp1);
        sec2Cipher?.close();
        sec2Cipher = cipher;
      } finally {
        hs.dispose();
      }
    });

  const requiresSec2 = () => currentInfo.sec2Required;

  const readInfo = async (): Promise<BridgeProvisionInfo> => {
    if (sec2Cipher) {
      currentInfo = normalizeBleInfo(
        parseBridgeInfoResponse(await sendSec2Ndjson(encodeInfoRequest())),
      );
      return currentInfo;
    }
    currentInfo = normalizeBleInfo(await readInfoFromGatt());
    return currentInfo;
  };

  const configure = async (payload: BridgeConfigurePayload): Promise<BridgeConfigureResponse> => {
    const line = encodeConfigureRequest(payload, 'ble', currentInfo.features);
    if (requiresSec2()) {
      if (!sec2Cipher) throw new BridgeProvisioningError('auth_required');
      return parseConfigureResponse(await sendSec2Ndjson(line));
    }
    return parseConfigureResponse(await sendPlainNdjson(line));
  };

  const identify = async (seconds?: number): Promise<{ ok: true }> => {
    const line = encodeIdentifyRequest(seconds);
    if (requiresSec2()) {
      if (!sec2Cipher) throw new BridgeProvisioningError('auth_required');
      return parseOkResponse(await sendSec2Ndjson(line));
    }
    return parseOkResponse(await sendPlainNdjson(line));
  };

  const sendControl = async (cmd: Record<string, unknown>): Promise<unknown> => {
    const line = `${JSON.stringify(cmd)}\n`;
    if (requiresSec2()) {
      if (!sec2Cipher) throw new BridgeProvisioningError('auth_required');
      return sendSec2Ndjson(line);
    }
    return sendPlainNdjson(line);
  };

  const nextOtaAck = (timeoutMs: number): Promise<BleOtaAck> => {
    const queued = otaAckQueue.shift();
    if (queued !== undefined) {
      return Promise.resolve(queued);
    }
    if (closed) {
      return Promise.reject(new Error('Bluetooth session is closed.'));
    }
    if (otaAborted) {
      return Promise.reject(new DOMException('Bluetooth OTA aborted.', 'AbortError'));
    }
    return new Promise<BleOtaAck>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (otaAckWaiter) otaAckWaiter = null;
        reject(
          new Error(
            `Bluetooth OTA timed out waiting for bridge acknowledgement after ${timeoutMs} ms.`,
          ),
        );
      }, timeoutMs);
      otaAckWaiter = {
        resolve: (ack: BleOtaAck) => {
          clearTimeout(timer);
          resolve(ack);
        },
        reject: (err: Error) => {
          clearTimeout(timer);
          reject(err);
        },
      };
    });
  };

  const abortOta = async (): Promise<{ ok: true }> => {
    otaAborted = true;
    if (otaAckWaiter) {
      const current = otaAckWaiter;
      otaAckWaiter = null;
      current.reject(new DOMException('Bluetooth OTA aborted.', 'AbortError'));
    }
    if (otaInProgress || closed) {
      return { ok: true };
    }
    return parseOkResponse(await sendControl({ op: 'ota_abort' }));
  };

  const flashOta = async (
    bytes: Uint8Array,
    boardVariant: string,
    onProgress?: (p: BleOtaProgress) => void,
    otaOpts?: { signal?: AbortSignal },
  ): Promise<void> => {
    if (closed) throw new Error('Bluetooth session is closed.');
    if (!otaChar) {
      throw new BridgeProvisioningError(
        'unknown_op',
        undefined,
        'This bridge firmware does not support Bluetooth OTA.',
      );
    }
    if (otaInProgress) {
      throw new BridgeProvisioningError('busy');
    }
    if (!bytes || bytes.byteLength === 0) {
      throw new Error('Firmware image is empty.');
    }
    if (requiresSec2() && !sec2Cipher) {
      throw new BridgeProvisioningError('auth_required');
    }
    if (otaOpts?.signal?.aborted) {
      throw new DOMException('Bluetooth OTA aborted.', 'AbortError');
    }

    otaInProgress = true;
    otaAborted = false;
    otaAckQueue.length = 0;

    const onSignalAbort = () => {
      otaAborted = true;
      if (otaAckWaiter) {
        const current = otaAckWaiter;
        otaAckWaiter = null;
        current.reject(new DOMException('Bluetooth OTA aborted.', 'AbortError'));
      }
    };
    otaOpts?.signal?.addEventListener('abort', onSignalAbort, { once: true });

    const onOtaNotification = (event: Event) => {
      const target = event.target as BluetoothRemoteGATTCharacteristic | null;
      const view = target?.value ?? otaChar?.value;
      if (!view) return;
      const text = td.decode(new Uint8Array(view.buffer, view.byteOffset, view.byteLength)).trim();
      if (!text) return;
      try {
        const ack = JSON.parse(text) as BleOtaAck;
        if (otaAckWaiter) {
          const current = otaAckWaiter;
          otaAckWaiter = null;
          current.resolve(ack);
        } else {
          otaAckQueue.push(ack);
        }
      } catch {
        if (otaAckWaiter) {
          const current = otaAckWaiter;
          otaAckWaiter = null;
          current.reject(new BridgeProvisioningError('invalid_json'));
        }
      }
    };

    let otaBegun = false;
    let otaFinished = false;
    otaChar.addEventListener('characteristicvaluechanged', onOtaNotification);

    try {
      const sha256 = await sha256Hex(bytes);
      if (otaAborted || otaOpts?.signal?.aborted) {
        throw new DOMException('Bluetooth OTA aborted.', 'AbortError');
      }

      const beginRaw = await sendControl({
        op: 'ota_begin',
        boardVariant,
        size: bytes.byteLength,
        sha256,
      });
      const beginObj = (beginRaw && typeof beginRaw === 'object' ? beginRaw : null) as {
        ok?: boolean;
        error?: string;
        maxChunk?: number;
      } | null;
      if (!beginObj || beginObj.ok !== true) {
        throw new BridgeProvisioningError(
          typeof beginObj?.error === 'string' && beginObj.error ? beginObj.error : 'internal_error',
        );
      }
      otaBegun = true;

      const maxChunk =
        typeof beginObj.maxChunk === 'number' && beginObj.maxChunk > 0
          ? Math.min(beginObj.maxChunk, BLE_OTA_MAX_CHUNK_BYTES)
          : BLE_OTA_MAX_CHUNK_BYTES;

      await otaChar.startNotifications();

      const startedAt = Date.now();
      let offset = 0;
      let lastAckedWindow = 0;

      while (offset < bytes.byteLength) {
        if (otaAborted || otaOpts?.signal?.aborted) {
          throw new DOMException('Bluetooth OTA aborted.', 'AbortError');
        }
        const chunkLen = Math.min(maxChunk, bytes.byteLength - offset);
        const pkt = encodeBleOtaPacket(offset, bytes.subarray(offset, offset + chunkLen));
        try {
          await writeOtaCharacteristicPacket(otaChar, pkt);
        } catch (err) {
          if (isPairingError(err)) {
            throw new Error(BLE_PAIRING_ERROR_MESSAGE, { cause: err });
          }
          throw err;
        }
        offset += chunkLen;

        const elapsedSec = Math.max(0.001, (Date.now() - startedAt) / 1000);
        onProgress?.({
          bytes: offset,
          total: bytes.byteLength,
          percent: Math.min(100, Math.round((offset / bytes.byteLength) * 100)),
          kbps: offset / 1024 / elapsedSec,
        });

        const nextWindow = Math.floor(offset / BLE_OTA_WINDOW_BYTES);
        if (nextWindow !== lastAckedWindow || offset >= bytes.byteLength) {
          const ack = await nextOtaAck(BLE_OTA_ACK_TIMEOUT_MS);
          if (!ack.ok) {
            throw new BridgeProvisioningError(
              typeof ack.error === 'string' && ack.error ? ack.error : 'internal_error',
            );
          }
          lastAckedWindow = nextWindow;
        }
      }

      if (otaAborted || otaOpts?.signal?.aborted) {
        throw new DOMException('Bluetooth OTA aborted.', 'AbortError');
      }
      parseOkResponse(await sendControl({ op: 'ota_finish' }));
      otaFinished = true;
    } catch (err) {
      if (otaBegun && !otaFinished && !closed) {
        await sendControl({ op: 'ota_abort' }).catch(() => {});
      }
      throw err;
    } finally {
      otaInProgress = false;
      otaOpts?.signal?.removeEventListener('abort', onSignalAbort);
      otaChar.removeEventListener('characteristicvaluechanged', onOtaNotification);
      await otaChar.stopNotifications().catch(() => {});
    }
  };

  return {
    device,
    get info() {
      return currentInfo;
    },
    get sec2Required() {
      return currentInfo.sec2Required;
    },
    get sec2Authenticated() {
      return sec2Cipher !== null;
    },
    authenticateSec2,
    readInfo,
    configure,
    identify,
    flashOta,
    abortOta,
    close,
  };
}
