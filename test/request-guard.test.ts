import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequestGuard, isAbortError } from '../src/lib/request-guard.ts';

test('createRequestGuard aborts superseded requests and tracks generation currency', () => {
  const guard = createRequestGuard();
  const first = guard.begin();
  assert.equal(first.signal.aborted, false);
  assert.equal(first.isCurrent(), true);

  const second = guard.begin();
  assert.equal(first.signal.aborted, true);
  assert.equal(first.isCurrent(), false);
  assert.equal(second.signal.aborted, false);
  assert.equal(second.isCurrent(), true);

  // Calling done() on a stale token must not clear the newer active controller.
  first.done();
  guard.abort();
  assert.equal(second.signal.aborted, true);
  assert.equal(second.isCurrent(), false);
});

test('createRequestGuard abort and dispose invalidate in-flight tokens and remain reusable', () => {
  const guard = createRequestGuard();
  const token = guard.begin();
  guard.dispose();
  assert.equal(token.signal.aborted, true);
  assert.equal(token.isCurrent(), false);

  // StrictMode remounts call begin() after cleanup dispose().
  const next = guard.begin();
  assert.equal(next.signal.aborted, false);
  assert.equal(next.isCurrent(), true);
  next.done();
  guard.abort();
  assert.equal(next.signal.aborted, false);
  assert.equal(next.isCurrent(), false);
});

test('isAbortError matches only AbortError and never TimeoutError or generic errors', () => {
  assert.equal(isAbortError(new DOMException('Aborted', 'AbortError')), true);
  assert.equal(isAbortError(Object.assign(new Error('cancelled'), { name: 'AbortError' })), true);
  assert.equal(isAbortError(new DOMException('Timed out', 'TimeoutError')), false);
  assert.equal(isAbortError(new Error('Network failure')), false);
  assert.equal(isAbortError(null), false);
  assert.equal(isAbortError('AbortError'), false);
});
