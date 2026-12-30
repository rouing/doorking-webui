/**
 * @module web/ui/bridge/web-serial-prov
 *
 * W3C Web Serial provisioning carrier over the ESP32-P4's dedicated USB-C CH343P UART0 (`PC-3`).
 *
 * CRITICAL (`C-10` / `PC-3`): Opens at 115200 8N1 (`flowControl: 'none'`) and immediately
 * de-asserts both DTR and RTS (`setSignals({ dataTerminalReady: false, requestToSend: false })`)
 * BEFORE any read or write, never asserting either signal afterwards. On Waveshare P4 boards,
 * RTS drives `EN` and DTR drives `GPIO35` (RMII `TXD1`).
 */
import { isWebSerialSupported } from '../serial/web-serial-stream.ts';
import {
  BridgeProvisioningError,
  encodeConfigureRequest,
  encodeIdentifyRequest,
  encodeInfoRequest,
  extractNdjsonLine,
  MAX_NDJSON_LINE_BYTES,
  NdjsonReassembler,
  parseBridgeInfoResponse,
  parseConfigureResponse,
  parseOkResponse,
  type BridgeConfigurePayload,
  type BridgeConfigureResponse,
  type BridgeProvisionInfo,
} from './provisioning.ts';

export const BRIDGE_UART_BAUD_RATE = 115200;
export const DEFAULT_SERIAL_COMMAND_TIMEOUT_MS = 3000;
export const DEFAULT_BOOT_RETRY_DELAY_MS = 400;
export const DEFAULT_INFO_BOOT_RETRIES = 2;

export { isWebSerialSupported };

/**
 * Prompts the user to select the bridge's USB-C UART0 serial port.
 * Must be called synchronously inside a user click gesture (no `await` before `requestPort()`).
 */
export function requestBridgeSerialPort(): Promise<SerialPort> {
  if (!isWebSerialSupported() || !navigator.serial) {
    return Promise.reject(
      new Error(
        'Web Serial is not supported in this browser. Use Chrome, Edge, or Opera on desktop over HTTPS.',
      ),
    );
  }
  return navigator.serial.requestPort();
}

export interface BridgeSerialProvOptions {
  commandTimeoutMs?: number;
  bootRetryDelayMs?: number;
  infoBootRetries?: number;
}

export interface BridgeSerialProvisioner {
  info(): Promise<BridgeProvisionInfo>;
  configure(
    payload: BridgeConfigurePayload,
    features: readonly string[],
  ): Promise<BridgeConfigureResponse>;
  identify(seconds?: number): Promise<{ ok: true }>;
  close(): Promise<void>;
}

/**
 * Opens a bridge USB-C UART0 `SerialPort` at 115200 8N1, de-asserts DTR/RTS immediately before any I/O,
 * and provides NDJSON `info`, `configure`, `identify`, and `close`.
 */
export async function openBridgeSerialProvisioner(
  port: SerialPort,
  opts: BridgeSerialProvOptions = {},
): Promise<BridgeSerialProvisioner> {
  const commandTimeoutMs = opts.commandTimeoutMs ?? DEFAULT_SERIAL_COMMAND_TIMEOUT_MS;
  const bootRetryDelayMs = opts.bootRetryDelayMs ?? DEFAULT_BOOT_RETRY_DELAY_MS;
  const infoBootRetries = opts.infoBootRetries ?? DEFAULT_INFO_BOOT_RETRIES;

  await port.open({
    baudRate: BRIDGE_UART_BAUD_RATE,
    dataBits: 8,
    stopBits: 1,
    parity: 'none',
    flowControl: 'none',
    bufferSize: 16384,
  });

  let readable: ReadableStream<Uint8Array>;
  let writer: WritableStreamDefaultWriter<Uint8Array> | null = null;

  // CRITICAL (C-10 / PC-3): De-assert DTR and RTS immediately after open() and before any read or write.
  try {
    await port.setSignals({ dataTerminalReady: false, requestToSend: false });
    if (!port.readable || !port.writable) {
      throw new Error('Serial port opened without readable/writable streams.');
    }
    readable = port.readable;
    writer = port.writable.getWriter();
  } catch (err) {
    await port.close().catch(() => {});
    throw err;
  }

  let closed = false;
  let closePromise: Promise<void> | null = null;
  let fatalError: Error | null = null;
  let inFlight = false;
  let firstInfoCompleted = false;

  const encoder = new TextEncoder();
  const reassembler = new NdjsonReassembler(MAX_NDJSON_LINE_BYTES);
  const jsonLineQueue: string[] = [];
  interface LineWaiter {
    resolve: (line: string) => void;
    reject: (err: Error) => void;
  }
  let lineWaiter: LineWaiter | null = null;
  let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  const resolveWaiter = (line: string): boolean => {
    if (!lineWaiter) return false;
    const current = lineWaiter;
    lineWaiter = null;
    current.resolve(line);
    return true;
  };

  const failFatal = (err: Error) => {
    if (!fatalError) fatalError = err;
    if (lineWaiter) {
      const current = lineWaiter;
      lineWaiter = null;
      current.reject(fatalError);
    }
  };

  const onPortDisconnect = () => {
    failFatal(new Error('Bridge USB-C serial port disconnected.'));
  };

  port.addEventListener?.('disconnect', onPortDisconnect);

  let discardingOversizeLine = false;
  const emitRawLine = (rawLine: string) => {
    const jsonLine = extractNdjsonLine(rawLine);
    if (!jsonLine) return;
    if (!resolveWaiter(jsonLine)) jsonLineQueue.push(jsonLine);
  };
  const handleChunk = (rawChunk: Uint8Array) => {
    let offset = 0;
    while (offset < rawChunk.byteLength) {
      const nlIdx = rawChunk.indexOf(0x0a, offset);
      if (discardingOversizeLine) {
        if (nlIdx === -1) return;
        discardingOversizeLine = false;
        offset = nlIdx + 1;
        continue;
      }
      const end = nlIdx === -1 ? rawChunk.byteLength : nlIdx + 1;
      const slice = rawChunk.subarray(offset, end);
      offset = end;
      try {
        for (const rawLine of reassembler.push(slice)) {
          emitRawLine(rawLine);
        }
      } catch (err) {
        if (err instanceof BridgeProvisioningError && err.code === 'request_too_large') {
          reassembler.reset();
          discardingOversizeLine = nlIdx === -1;
          continue;
        }
        throw err;
      }
    }
  };
  const pumpPromise = (async () => {
    const reader = readable.getReader();
    activeReader = reader;
    try {
      while (!closed && !fatalError) {
        const { value, done } = await reader.read();
        if (done) {
          if (!closed) failFatal(new Error('Bridge serial readable stream closed unexpectedly.'));
          break;
        }
        if (!value || value.byteLength === 0) continue;
        handleChunk(value);
      }
    } catch (err) {
      if (!closed) {
        failFatal(err instanceof Error ? err : new Error(String(err)));
      }
    } finally {
      if (activeReader === reader) activeReader = null;
      try {
        reader.releaseLock();
      } catch {
        /* ignore */
      }
    }
  })();

  function nextJsonLine(timeoutMs: number): Promise<string> {
    const queued = jsonLineQueue.shift();
    if (queued !== undefined) {
      return Promise.resolve(queued);
    }
    if (closed) return Promise.reject(new Error('Serial provisioner is closed.'));
    if (fatalError) return Promise.reject(fatalError);

    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (lineWaiter) lineWaiter = null;
        reject(new Error(`Bridge serial command timed out after ${timeoutMs} ms.`));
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

  async function sendNdjson(ndjson: string): Promise<unknown> {
    if (closed) throw new Error('Serial provisioner is closed.');
    if (fatalError) throw fatalError;
    if (inFlight) throw new BridgeProvisioningError('busy');
    if (!writer) throw new Error('Serial port is not writable.');

    inFlight = true;
    jsonLineQueue.length = 0;

    try {
      await writer.write(encoder.encode(ndjson));
      const line = await nextJsonLine(commandTimeoutMs);
      try {
        return JSON.parse(line);
      } catch {
        throw new BridgeProvisioningError('invalid_json');
      }
    } finally {
      inFlight = false;
    }
  }

  const info = async (): Promise<BridgeProvisionInfo> => {
    const maxAttempts = firstInfoCompleted ? 1 : 1 + Math.max(0, infoBootRetries);
    let lastError: unknown;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempt > 0 && bootRetryDelayMs > 0) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, bootRetryDelayMs);
        });
      }
      try {
        const parsed = parseBridgeInfoResponse(await sendNdjson(encodeInfoRequest()));
        firstInfoCompleted = true;
        return parsed;
      } catch (err) {
        lastError = err;
        const isRetryableBootError =
          !closed &&
          !fatalError &&
          attempt + 1 < maxAttempts &&
          ((err instanceof BridgeProvisioningError && err.code === 'invalid_json') ||
            (err instanceof Error && err.message.includes('timed out')));
        if (!isRetryableBootError) {
          throw err;
        }
      }
    }

    throw lastError;
  };

  const configure = async (
    payload: BridgeConfigurePayload,
    features: readonly string[],
  ): Promise<BridgeConfigureResponse> => {
    const line = encodeConfigureRequest(payload, 'serial', features);
    return parseConfigureResponse(await sendNdjson(line));
  };

  const identify = async (seconds?: number): Promise<{ ok: true }> => {
    const line = encodeIdentifyRequest(seconds);
    return parseOkResponse(await sendNdjson(line));
  };

  const withTimeout = (p: Promise<unknown>, ms: number): Promise<void> =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      p.then(
        () => {
          clearTimeout(timer);
          resolve();
        },
        () => {
          clearTimeout(timer);
          resolve();
        },
      );
    });

  const close = (): Promise<void> => {
    if (closePromise) return closePromise;
    closePromise = (async () => {
      closed = true;
      fatalError ??= new Error('Serial provisioner closed.');
      port.removeEventListener?.('disconnect', onPortDisconnect);
      reassembler.reset();
      jsonLineQueue.length = 0;

      if (lineWaiter) {
        const current = lineWaiter;
        lineWaiter = null;
        current.reject(fatalError);
      }

      if (activeReader) {
        await withTimeout(activeReader.cancel(), 250);
      }
      await withTimeout(pumpPromise, 250);

      if (writer) {
        const w = writer;
        writer = null;
        try {
          w.releaseLock();
        } catch {
          /* ignore */
        }
      }

      await withTimeout(port.close(), 500);
    })();
    return closePromise;
  };

  return { info, configure, identify, close };
}
