/**
 * @module web/ui/serial/stream-utils
 *
 * Shared low-level primitives for DoorKing serial stream protocols (`series30-stream`, `series1812-stream`).
 */

/** Formats a single byte as `0xNN`. */
export const hexByte = (byte: number): string => `0x${byte.toString(16).padStart(2, '0')}`;

/** Throws the error produced by `makeError` if `signal` is already aborted. */
export function checkAborted(signal: AbortSignal | undefined, makeError: () => Error): void {
  if (signal?.aborted) throw makeError();
}

/** ES2023-safe abortable delay that rejects with `makeError()` when `signal` aborts. */
export function sleepAbortable(ms: number, signal: AbortSignal | undefined, makeError: () => Error): Promise<void> {
  if (signal?.aborted) return Promise.reject(makeError());
  const delay = Math.max(0, ms);
  if (!signal) return new Promise((resolve) => { setTimeout(resolve, delay); });
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(makeError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delay);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
