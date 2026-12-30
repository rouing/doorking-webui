/**
 * @module web/ui/lib/request-guard
 *
 * Per-component request lifecycle guard that aborts superseded or unmounted in-flight fetches.
 */
import { useEffect, useRef } from 'react';

export interface RequestToken {
  readonly signal: AbortSignal;
  isCurrent(): boolean;
  done(): void;
}

export interface RequestGuard {
  begin(): RequestToken;
  abort(): void;
  dispose(): void;
}

/**
 * Creates a generation-tracked abort guard. Calling `begin()` aborts any prior in-flight request
 * for this guard; calling `abort()` or `dispose()` aborts the active request and invalidates all
 * previously issued tokens.
 */
export function createRequestGuard(): RequestGuard {
  let generation = 0;
  let active: AbortController | null = null;

  const abort = () => {
    generation += 1;
    if (active !== null) {
      const prev = active;
      active = null;
      prev.abort();
    }
  };

  return {
    begin(): RequestToken {
      abort();
      const currentGen = generation;
      const controller = new AbortController();
      active = controller;
      return {
        signal: controller.signal,
        isCurrent: () => currentGen === generation && !controller.signal.aborted,
        done: () => {
          if (active === controller) active = null;
        },
      };
    },
    abort,
    dispose: abort,
  };
}

/**
 * React hook providing a stable `RequestGuard` that aborts in-flight requests on unmount.
 * Safe under React StrictMode double-mounting because `dispose()` does not prevent later `begin()` calls.
 */
export function useRequestGuard(): RequestGuard {
  const guardRef = useRef<RequestGuard | null>(null);
  if (guardRef.current === null) {
    guardRef.current = createRequestGuard();
  }
  useEffect(() => {
    const guard = guardRef.current;
    return () => {
      guard?.dispose();
    };
  }, []);
  return guardRef.current;
}

/**
 * Runs async steps sequentially, stopping immediately if `isCurrent()` returns false before any step.
 */
export async function runWhileCurrent(
  isCurrent: () => boolean,
  steps: ReadonlyArray<() => Promise<void>>,
): Promise<void> {
  for (const step of steps) {
    if (!isCurrent()) return;
    await step();
  }
}

/** Returns true only for explicit cancellation aborts (`name === 'AbortError'`), never `TimeoutError`. */
export function isAbortError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'name' in err && err.name === 'AbortError';
}
