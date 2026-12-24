import assert from 'node:assert/strict';
import test from 'node:test';
import { txTone } from '../src/format.ts';
import {
  base64ToBytes,
  base64UrlToBytes,
  bytesToBase64,
  isSafeHttpsUrl,
  sha256Hex,
} from '../src/lib/shared.ts';
import { sleepAbortable } from '@rouing/doorking-protocol/stream-utils';
import { isNewerVersion } from '../src/settings/bridge-admin-helpers.ts';
import type { TransactionRow } from '../src/types.ts';

test('isNewerVersion handles v prefix, multi-digit components, pre-release, equal/older, and invalid input', () => {
  assert.equal(isNewerVersion('1.10.0', '1.2.9'), true);
  assert.equal(isNewerVersion('v2.0.0', '1.99.99'), true);
  assert.equal(isNewerVersion('1.2.10', 'v1.2.9'), true);
  assert.equal(isNewerVersion('1.2', '1.1.9'), true);
  assert.equal(isNewerVersion('1.2.3-rc.1', '1.2.2'), true);

  assert.equal(isNewerVersion('1.2.3', '1.2.3'), false);
  assert.equal(isNewerVersion('v1.2.3', '1.2.3'), false);
  assert.equal(isNewerVersion('1.2.2', '1.2.3'), false);
  assert.equal(isNewerVersion('1.2.3-rc.1', '1.2.3'), false);
  assert.equal(isNewerVersion('1.2.3', '1.2.3+build.1'), false);

  assert.equal(isNewerVersion('1.2.3', null), false);
  assert.equal(isNewerVersion('1.2.3', undefined), false);
  assert.equal(isNewerVersion('1.2.3', ''), false);
  assert.equal(isNewerVersion('not-a-version', '1.0.0'), false);
  assert.equal(isNewerVersion('1.2.3', 'invalid'), false);
  assert.equal(isNewerVersion('1.2.3.4', '1.2.3'), false);
});

test('isSafeHttpsUrl allows only valid https: absolute URLs', () => {
  assert.equal(isSafeHttpsUrl('https://github.com/org/repo/releases/tag/v1.0.0'), true);
  assert.equal(isSafeHttpsUrl('HTTPS://example.com/path'), true);

  assert.equal(isSafeHttpsUrl('http://github.com/org/repo/releases/tag/v1.0.0'), false);
  assert.equal(isSafeHttpsUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpsUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeHttpsUrl('file:///etc/passwd'), false);
  assert.equal(isSafeHttpsUrl('/relative/path'), false);
  assert.equal(isSafeHttpsUrl(''), false);
  assert.equal(isSafeHttpsUrl(null), false);
  assert.equal(isSafeHttpsUrl(undefined), false);
});

test('consolidated base64, base64url, and sha256Hex helpers handle edge cases cleanly', async () => {
  assert.equal(bytesToBase64(new Uint8Array(0)), '');
  assert.equal(base64ToBytes('').byteLength, 0);

  const sample = new Uint8Array([0xfb, 0xff, 0xee, 0x00, 0x01, 0x7f, 0x80]);
  const b64 = bytesToBase64(sample);
  assert.deepEqual(base64ToBytes(b64), sample);

  // Unpadded URL-safe base64 containing '-' and '_'
  const b64url = b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  assert.deepEqual(base64UrlToBytes(b64url), sample);

  assert.equal(
    await sha256Hex(new Uint8Array(0)),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  );
  assert.equal(
    await sha256Hex(new TextEncoder().encode('abc')),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );

  // Round-trip a buffer > 8 KiB (20 KiB)
  const large = new Uint8Array(20 * 1024);
  for (let i = 0; i < large.length; i += 1) large[i] = i % 256;
  const largeB64 = bytesToBase64(large);
  assert.deepEqual(base64ToBytes(largeB64), large);
});

const txRow = (overrides: Partial<TransactionRow>): TransactionRow => ({
  ts: 0,
  minute: '2026-01-01 00:00',
  date: '01/01/26',
  time: '00:00',
  eventType: 'Entry',
  number: null,
  lookup: null,
  name: '',
  access: '',
  relay: '',
  apb: '',
  directoryCode: '',
  camera: false,
  raw: '',
  ...overrides,
});

test('txTone classifies Admit, Deny, Denied, system events, and blank access', () => {
  assert.equal(txTone(txRow({ access: 'Admit' })), 'green');
  assert.equal(txTone(txRow({ access: 'Deny' })), 'red');
  assert.equal(txTone(txRow({ access: 'Denied' })), 'red');
  assert.equal(txTone(txRow({ eventType: 'System', access: '' })), 'amber');
  assert.equal(
    txTone(txRow({ eventType: '', lookup: null, name: 'Power On', access: '' })),
    'amber',
  );
  assert.equal(txTone(txRow({ access: '' })), null);
});

test('sleepAbortable returns a rejected Promise on an already-aborted signal', async () => {
  const controller = new AbortController();
  controller.abort();
  const err = new Error('already aborted');
  const promise = sleepAbortable(1000, controller.signal, () => err);
  assert.ok(promise instanceof Promise);
  await assert.rejects(promise, (caught) => caught === err);
});
