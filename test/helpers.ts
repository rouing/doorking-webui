/**
 * Asserts that `value` is neither `null` nor `undefined` and returns it narrowed to `T`.
 * Keeps test assertions strict under `noUncheckedIndexedAccess` without `!` assertions.
 */
export function must<T>(value: T | null | undefined, msg = 'Expected value to be defined'): T {
  if (value === null || value === undefined) {
    throw new Error(msg);
  }
  return value;
}
