/// <reference path="./web-bluetooth.d.ts" />
/**
 * @module web/ui/bridge/web-bluetooth
 *
 * W3C Web Bluetooth provisioning carrier for `p4-wifi6` ESP32-P4 Serial Bridge (`PC-2`, `CP-2`, `CP-3`).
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

export const BRIDGE_BLE_NAME_PREFIX = 'DKS-Bridge-';
export const BRIDGE_BLE_SERVICE_UUID = 'd9a40000-7b3c-4f2e-9a1d-6c8e5f102b00';
export const BRIDGE_BLE_CONTROL_CHAR_UUID = 'd9a40002-7b3c-4f2e-9a1d-6c8e5f102b00';
export const BLE_PLAIN_CHUNK_BYTES = 20;
export const DEFAULT_BLE_COMMAND_TIMEOUT_MS = 8000;

export const BLE_PAIRING_ERROR_MESSAGE =
  'The bridge needs a secure Bluetooth connection. Accept the pairing request, or try again.';

/** Whether the browser supports Web Bluetooth in the current secure context. */
export function isWebBluetoothSupported(): boolean {
  return (
    typeof navigator !== 'undefined'
    && 'bluetooth' in navigator
    && navigator.bluetooth != null
    && (typeof window === 'undefined' || window.isSecureContext)
  );
}

/**
 * Prompts the user to select a `DKS-Bridge-*` Bluetooth device (`CP-2`).
 * Must be called synchronously inside a user click gesture (no `await` before `requestDevice()`).
 */
export function requestBridgeBluetoothDevice(): Promise<BluetoothDevice> {
  if (!isWebBluetoothSupported() || !navigator.bluetooth) {
    return Promise.reject(
      new Error('Web Bluetooth is not supported in this browser. Use Chrome or Edge on desktop or Android over HTTPS.'),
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
  const raw = typeof payload === 'string' ? new TextEncoder().encode(payload) : payload;
  let bytes: Uint8Array;
  if (raw.byteLength === 0 || raw[raw.byteLength - 1] !== 0x0a) {
    bytes = new Uint8Array(raw.byteLength + 1);
    bytes.set(raw, 0);
    bytes[raw.byteLength] = 0x0a;
  } else {
    bytes = raw;
  }

  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += maxChunkBytes) {
    chunks.push(bytes.subarray(offset, Math.min(offset + maxChunkBytes, bytes.byteLength)));
  }
  return chunks;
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

export interface BridgeBluetoothOptions {
  commandTimeoutMs?: number;
}

export interface BridgeBluetoothSession {
  readonly device: BluetoothDevice;
  readonly info: BridgeProvisionInfo;
  readonly sec2Required: boolean;
  readInfo(): Promise<BridgeProvisionInfo>;
  configure(payload: BridgeConfigurePayload): Promise<BridgeConfigureResponse>;
  identify(seconds?: number): Promise<{ ok: true }>;
  close(): Promise<void>;
}

/**
 * Connects to a `DKS-Bridge-*` BLE device, subscribes to Control notifications, reads `info`
 * via the Control characteristic first, and exposes plain NDJSON provisioning when `!sec2Required`.
 * When `sec2Required` is `true`, surfaces `sec2Required` cleanly for Wave 13 `sec2.ts` handoff.
 */
export async function connectBridgeBluetooth(
  device: BluetoothDevice,
  opts: BridgeBluetoothOptions = {},
): Promise<BridgeBluetoothSession> {
  if (!device.gatt) {
    throw new Error('Selected Bluetooth device does not expose a GATT server.');
  }
  const commandTimeoutMs = opts.commandTimeoutMs ?? DEFAULT_BLE_COMMAND_TIMEOUT_MS;

  const gatt = await device.gatt.connect();
  let controlChar: BluetoothRemoteGATTCharacteristic;
  try {
    const service = await gatt.getPrimaryService(BRIDGE_BLE_SERVICE_UUID);
    controlChar = await service.getCharacteristic(BRIDGE_BLE_CONTROL_CHAR_UUID);
  } catch (err) {
    try { gatt.disconnect(); } catch { /* ignore */ }
    throw err;
  }

  let closed = false;
  let inFlight = false;
  const reassembler = new NdjsonReassembler(MAX_NDJSON_LINE_BYTES);
  const lineQueue: string[] = [];
  let lineWaiter: { resolve: (line: string) => void; reject: (err: Error) => void } | null = null;

  const failWaiter = (err: Error) => {
    if (!lineWaiter) return;
    const current = lineWaiter;
    lineWaiter = null;
    current.reject(err);
  };

  const onNotification = (event: Event) => {
    const target = event.target as BluetoothRemoteGATTCharacteristic | null;
    const view = target?.value ?? controlChar.value;
    if (!view) return;
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    try {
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
    detachListeners();
    failWaiter(new Error('Bluetooth connection to bridge was lost.'));
  };

  controlChar.addEventListener('characteristicvaluechanged', onNotification);
  device.addEventListener('gattserverdisconnected', onDisconnected);

  try {
    await controlChar.startNotifications();
  } catch (err) {
    detachListeners();
    try { gatt.disconnect(); } catch { /* ignore */ }
    throw err;
  }

  function nextLine(timeoutMs: number): Promise<string> {
    if (lineQueue.length > 0) {
      return Promise.resolve(lineQueue.shift()!);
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

  async function sendPlainNdjson(ndjson: string): Promise<unknown> {
    if (closed) throw new Error('Bluetooth session is closed.');
    if (inFlight) throw new BridgeProvisioningError('busy');
    inFlight = true;
    lineQueue.length = 0;
    reassembler.reset();

    try {
      const chunks = chunkBlePlainWrite(ndjson, BLE_PLAIN_CHUNK_BYTES);
      for (const chunk of chunks) {
        try {
          await writeCharacteristicChunk(controlChar, chunk);
        } catch (err) {
          if (isPairingError(err)) {
            throw new Error(BLE_PAIRING_ERROR_MESSAGE);
          }
          throw err;
        }
      }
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

  const close = async (): Promise<void> => {
    detachListeners();
    if (closed) return;
    closed = true;
    failWaiter(new Error('Bluetooth session closed.'));
    try {
      await controlChar.stopNotifications();
    } catch { /* ignore */ }
    try {
      if (gatt.connected) gatt.disconnect();
    } catch { /* ignore */ }
  };

  let currentInfo: BridgeProvisionInfo;
  try {
    currentInfo = parseBridgeInfoResponse(await sendPlainNdjson(encodeInfoRequest()));
  } catch (err) {
    await close();
    throw err;
  }

  const readInfo = async (): Promise<BridgeProvisionInfo> => {
    currentInfo = parseBridgeInfoResponse(await sendPlainNdjson(encodeInfoRequest()));
    return currentInfo;
  };

  const configure = async (payload: BridgeConfigurePayload): Promise<BridgeConfigureResponse> => {
    if (currentInfo.sec2Required) {
      throw new BridgeProvisioningError('auth_required');
    }
    const line = encodeConfigureRequest(payload, 'ble', currentInfo.features);
    return parseConfigureResponse(await sendPlainNdjson(line));
  };

  const identify = async (seconds?: number): Promise<{ ok: true }> => {
    if (currentInfo.sec2Required) {
      throw new BridgeProvisioningError('auth_required');
    }
    const line = encodeIdentifyRequest(seconds);
    return parseOkResponse(await sendPlainNdjson(line));
  };

  return {
    device,
    get info() { return currentInfo; },
    get sec2Required() { return currentInfo.sec2Required; },
    readInfo,
    configure,
    identify,
    close,
  };
}
