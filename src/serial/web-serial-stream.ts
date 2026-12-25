/**
 * @module web/ui/serial/web-serial-stream
 *
 * W3C Web Serial API ByteStream adapter for DoorKing Series-30 boards.
 *
 * Opens the physical SerialPort ONCE per high-level operation, asserts DTR/RTS, runs a persistent
 * background reader pump into a bounded queue (never calling `reader.cancel()` on read timeouts),
 * enforces write timeouts with actionable 3-wire cable diagnostics, handles disconnect and
 * recoverable framing/parity/overrun errors, and provides soft-close ByteStreams so retries and
 * multi-step relay sequences reuse the open OS port cleanly without `InvalidStateError`.
 */
import type { ByteStream, StreamFactory } from '@rouing/doorking-protocol/series30';

export const MAX_BUFFER_BYTES = 256 * 1024;
export const DEFAULT_WRITE_TIMEOUT_MS = 5000;
const DEFAULT_SOFT_CLOSE_DELAY_MS = 50;

export type SerialBaudRate = 9600 | 19200;
export type SerialFlowControl = 'hardware' | 'none';

const RECOVERABLE_SERIAL_ERRORS = new Set([
  'BreakError',
  'FramingError',
  'ParityError',
  'BufferOverrunError',
]);

export interface WebSerialSessionOptions {
  baudRate: SerialBaudRate;
  flowControl: SerialFlowControl;
  signal?: AbortSignal;
  writeTimeoutMs?: number;
  softCloseDelayMs?: number;
  maxBufferBytes?: number;
}

export interface WebSerialSession {
  connect: StreamFactory;
  closeSession: () => Promise<void>;
  readonly writeFailed: boolean;
  readonly closeFailed: boolean;
}

/** Whether the browser supports Web Serial in the current secure context. */
export function isWebSerialSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'serial' in navigator &&
    navigator.serial !== null &&
    navigator.serial !== undefined &&
    (typeof window === 'undefined' || window.isSecureContext)
  );
}

/** Prompts the user to select a serial port (must be invoked directly inside a user click gesture). */
export async function requestSerialPort(): Promise<SerialPort> {
  if (!isWebSerialSupported() || !navigator.serial) {
    throw new Error(
      'Web Serial is not supported in this browser. Use Chrome, Edge, or Opera on desktop over HTTPS.',
    );
  }
  return navigator.serial.requestPort();
}

/** Lists previously granted serial ports for this origin. */
export async function getGrantedSerialPorts(): Promise<SerialPort[]> {
  if (!isWebSerialSupported() || !navigator.serial) return [];
  try {
    return await navigator.serial.getPorts();
  } catch {
    return [];
  }
}

/** Formats a human-readable label for a Web Serial port using USB VID/PID when available. */
export function formatSerialPortLabel(port: SerialPort): string {
  try {
    const info = port.getInfo();
    if (info.usbVendorId !== undefined && info.usbProductId !== undefined) {
      const vid = info.usbVendorId.toString(16).padStart(4, '0').toUpperCase();
      const pid = info.usbProductId.toString(16).padStart(4, '0').toUpperCase();
      return `USB Serial (${vid}:${pid})`;
    }
    if (info.usbVendorId !== undefined) {
      const vid = info.usbVendorId.toString(16).padStart(4, '0').toUpperCase();
      return `USB Serial (${vid})`;
    }
  } catch {
    /* ignore */
  }
  return 'Serial port';
}

function abortedError(): Error {
  return new Error('Operation cancelled');
}

/**
 * Opens a physical Web Serial port once and exposes a reusable `connect()` StreamFactory plus `closeSession()`.
 */
export async function openWebSerialSession(
  port: SerialPort,
  opts: WebSerialSessionOptions,
): Promise<WebSerialSession> {
  if (opts.signal?.aborted) throw abortedError();

  const maxBufferBytes = opts.maxBufferBytes ?? MAX_BUFFER_BYTES;
  const writeTimeoutMs = opts.writeTimeoutMs ?? DEFAULT_WRITE_TIMEOUT_MS;
  const softCloseDelayMs = opts.softCloseDelayMs ?? DEFAULT_SOFT_CLOSE_DELAY_MS;

  await port.open({
    baudRate: opts.baudRate,
    dataBits: 8,
    stopBits: 1,
    parity: 'none',
    flowControl: opts.flowControl,
    bufferSize: 16384,
  });

  try {
    await port.setSignals({ dataTerminalReady: true, requestToSend: true }).catch(() => {});
    if (!port.readable || !port.writable) {
      throw new Error('Serial port opened without readable/writable streams.');
    }
  } catch (err) {
    await port.close().catch(() => {});
    throw err;
  }

  let closed = false;
  let closePromise: Promise<void> | null = null;
  let fatalError: Error | null = null;
  let writeFailed = false;
  let closeFailed = false;
  let bufferedBytes = 0;
  const chunks: Uint8Array[] = [];
  let waiter: { resolve: () => void; reject: (err: Error) => void } | null = null;
  let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let writer: WritableStreamDefaultWriter<Uint8Array> | null = port.writable.getWriter();

  const notifyData = () => {
    if (!waiter) return;
    const current = waiter;
    waiter = null;
    current.resolve();
  };

  const failFatal = (err: Error) => {
    if (!fatalError) fatalError = err;
    if (waiter) {
      const current = waiter;
      waiter = null;
      current.reject(fatalError);
    }
  };

  const onPortDisconnect = () => {
    failFatal(new Error('Serial adapter disconnected.'));
  };

  const onSerialDisconnect = (event: Event) => {
    if (event.target === port) onPortDisconnect();
  };

  const onSignalAbort = () => {
    if (waiter) {
      const current = waiter;
      waiter = null;
      current.reject(abortedError());
    }
  };

  port.addEventListener?.('disconnect', onPortDisconnect);
  const serialHost = typeof navigator !== 'undefined' ? navigator.serial : undefined;
  serialHost?.addEventListener?.('disconnect', onSerialDisconnect);
  opts.signal?.addEventListener('abort', onSignalAbort, { once: true });

  const pumpPromise = (async () => {
    while (!closed && !fatalError) {
      const readable = port.readable;
      if (!readable) {
        if (!closed) failFatal(new Error('Serial port readable stream ended.'));
        break;
      }
      const reader = readable.getReader();
      activeReader = reader;
      let endedCleanly = false;
      try {
        while (!closed && !fatalError) {
          const { value, done } = await reader.read();
          if (done) {
            endedCleanly = true;
            break;
          }
          if (!value || value.byteLength === 0) continue;
          if (bufferedBytes + value.byteLength > maxBufferBytes) {
            failFatal(
              new Error(
                `Serial receive buffer overflow: exceeded ${maxBufferBytes.toLocaleString('en-US')} bytes.`,
              ),
            );
            break;
          }
          chunks.push(value.slice());
          bufferedBytes += value.byteLength;
          notifyData();
        }
      } catch (err) {
        if (closed) break;
        const name = (err as { name?: string } | null)?.name ?? '';
        if (RECOVERABLE_SERIAL_ERRORS.has(name) && port.readable) {
          // Recoverable framing/parity/break/overrun: release lock in finally and re-acquire reader.
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 10);
          });
          continue;
        }
        failFatal(err instanceof Error ? err : new Error(String(err)));
        break;
      } finally {
        if (activeReader === reader) activeReader = null;
        try {
          reader.releaseLock();
        } catch {
          /* ignore */
        }
      }
      if (endedCleanly && !closed && !fatalError) {
        failFatal(new Error('Serial port readable stream closed unexpectedly.'));
        break;
      }
    }
  })();

  function takeBytes(maxCount: number): Uint8Array {
    if (maxCount <= 0 || bufferedBytes === 0) return new Uint8Array(0);
    const total = Math.min(maxCount, bufferedBytes);
    const out = new Uint8Array(total);
    let offset = 0;
    while (offset < total && chunks.length > 0) {
      const head = chunks[0];
      if (!head) break;
      const need = total - offset;
      if (head.byteLength <= need) {
        out.set(head, offset);
        offset += head.byteLength;
        bufferedBytes -= head.byteLength;
        chunks.shift();
      } else {
        out.set(head.subarray(0, need), offset);
        chunks[0] = head.subarray(need);
        bufferedBytes -= need;
        offset += need;
      }
    }
    return out;
  }

  function clearBuffer(): void {
    chunks.length = 0;
    bufferedBytes = 0;
  }

  function assertSessionOpen(): void {
    if (closed) throw new Error('Serial session is closed.');
    if (fatalError) throw fatalError;
  }

  async function read(count: number, timeoutMs: number): Promise<Uint8Array> {
    assertSessionOpen();
    if (opts.signal?.aborted) throw abortedError();
    if (bufferedBytes > 0) return takeBytes(count);
    if (timeoutMs <= 0) return new Uint8Array(0);

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (waiter) waiter = null;
        resolve();
      }, timeoutMs);
      waiter = {
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (err: Error) => {
          clearTimeout(timer);
          reject(err);
        },
      };
    });

    assertSessionOpen();
    if (opts.signal?.aborted) throw abortedError();
    return bufferedBytes > 0 ? takeBytes(count) : new Uint8Array(0);
  }

  async function drain(durationMs: number): Promise<void> {
    assertSessionOpen();
    if (opts.signal?.aborted) throw abortedError();

    if (durationMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          clearTimeout(timer);
          reject(abortedError());
        };
        const timer = setTimeout(() => {
          opts.signal?.removeEventListener('abort', onAbort);
          resolve();
        }, durationMs);
        opts.signal?.addEventListener('abort', onAbort, { once: true });
      });
    }

    assertSessionOpen();
    clearBuffer();
  }

  async function write(data: Uint8Array): Promise<void> {
    try {
      assertSessionOpen();
      if (!writer) {
        if (!port.writable) throw new Error('Serial port is not writable.');
        writer = port.writable.getWriter();
      }
    } catch (err) {
      writeFailed = true;
      throw err;
    }

    const activeWriter = writer;
    // Allow a brief best-effort 'E' abort byte or packed relay payload when signal is already aborted; otherwise enforce full writeTimeoutMs.
    const alreadyAborted = Boolean(opts.signal?.aborted);
    const limitMs = alreadyAborted ? Math.min(writeTimeoutMs, 500) : writeTimeoutMs;
    const deadline = Date.now() + limitMs;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!alreadyAborted) opts.signal?.removeEventListener('abort', onAbort);
        if (err) reject(err);
        else resolve();
      };

      const failWriteTimeout = () => {
        writeFailed = true;
        const timeoutErr =
          opts.flowControl === 'hardware'
            ? new Error(
                'Serial write timed out (hardware RTS/CTS flow control stalled). Switch Flow control to None (3-wire cable) and try again.',
              )
            : new Error(`Serial write timed out after ${limitMs} ms.`);
        failFatal(timeoutErr);
        void activeWriter.abort(timeoutErr).catch(() => {});
        finish(timeoutErr);
      };

      let timer = setTimeout(failWriteTimeout, limitMs);

      // Keep an in-flight write alive up to 500 ms after abort so a half-sent relay command can finish cleanly.
      const onAbort = () => {
        if (settled) return;
        clearTimeout(timer);
        const capMs = Math.min(500, Math.max(0, deadline - Date.now()));
        timer = setTimeout(() => {
          writeFailed = true;
          const cancelErr = abortedError();
          failFatal(cancelErr);
          void activeWriter.abort(cancelErr).catch(() => {});
          finish(cancelErr);
        }, capMs);
      };

      if (!alreadyAborted) {
        opts.signal?.addEventListener('abort', onAbort, { once: true });
      }

      activeWriter.write(data).then(
        () => finish(),
        (err: unknown) => {
          const writeErr = err instanceof Error ? err : new Error(String(err));
          writeFailed = true;
          if (!alreadyAborted) failFatal(writeErr);
          finish(writeErr);
        },
      );
    });
  }

  const connect: StreamFactory = (): Promise<ByteStream> => {
    if (closed) return Promise.reject(new Error('Serial session is closed.'));
    if (fatalError) return Promise.reject(fatalError);
    if (opts.signal?.aborted) return Promise.reject(abortedError());

    return Promise.resolve({
      read,
      write,
      drain,
      close: async () => {
        clearBuffer();
        if (!closed && !fatalError && softCloseDelayMs > 0) {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, softCloseDelayMs);
          });
          clearBuffer();
        }
      },
    });
  };

  const withTimeout = (p: Promise<unknown>, ms: number): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), ms);
      p.then(
        () => done(true),
        () => done(false),
      );
    });

  const closeSession = (): Promise<void> => {
    if (closePromise) return closePromise;
    closePromise = (async () => {
      closed = true;
      port.removeEventListener?.('disconnect', onPortDisconnect);
      serialHost?.removeEventListener?.('disconnect', onSerialDisconnect);
      opts.signal?.removeEventListener('abort', onSignalAbort);

      if (waiter) {
        const current = waiter;
        waiter = null;
        current.reject(new Error('Serial session closed.'));
      }

      if (activeReader) {
        await withTimeout(activeReader.cancel(), 250);
      }
      await withTimeout(pumpPromise, 250);

      if (writer) {
        const w = writer;
        writer = null;
        if (fatalError) {
          // Bound writer.abort() because WHATWG WritableStream waits for an in-flight stalled sink write.
          await withTimeout(w.abort(fatalError), 250);
        }
        try {
          w.releaseLock();
        } catch {
          /* ignore */
        }
      }

      if (!(await withTimeout(port.close(), 500))) closeFailed = true;
    })();
    return closePromise;
  };

  return {
    connect,
    closeSession,
    get writeFailed() {
      return writeFailed;
    },
    get closeFailed() {
      return closeFailed;
    },
  };
}
