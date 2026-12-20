import assert from 'node:assert/strict';
import test from 'node:test';

import { sha256Hex } from '../src/lib/shared.ts';
import {
  APP_PARTITION_OFFSET,
  bytesToBinaryString,
  isEsp32P4Chip,
  MAX_MERGED_IMAGE_BYTES,
  MIN_MERGED_IMAGE_BYTES,
  validateAppImage,
  validateMergedImage,
} from '../src/bridge/web-flasher.ts';

test('isEsp32P4Chip matches ESP32-P4 variants case-insensitively and rejects other chips', () => {
  assert.equal(isEsp32P4Chip('ESP32-P4'), true);
  assert.equal(isEsp32P4Chip('esp32-p4'), true);
  assert.equal(isEsp32P4Chip('esp32p4'), true);
  assert.equal(isEsp32P4Chip('  ESP32-P4 (revision v1.0)  '), true);

  assert.equal(isEsp32P4Chip('ESP32-S3'), false);
  assert.equal(isEsp32P4Chip('ESP32'), false);
  assert.equal(isEsp32P4Chip('ESP32-C6'), false);
  assert.equal(isEsp32P4Chip(''), false);
});

test('validateMergedImage enforces non-empty, >= 64 KB, and <= 16 MB bounds', () => {
  assert.deepEqual(validateMergedImage(new Uint8Array(0)), {
    ok: false,
    error: 'Firmware image is empty.',
  });

  const tooSmall = validateMergedImage(new Uint8Array(MIN_MERGED_IMAGE_BYTES - 1));
  assert.equal(tooSmall.ok, false);

  assert.deepEqual(validateMergedImage(new Uint8Array(MIN_MERGED_IMAGE_BYTES)), { ok: true });
  assert.deepEqual(validateMergedImage(new Uint8Array(MAX_MERGED_IMAGE_BYTES)), { ok: true });

  const tooLarge = validateMergedImage(new Uint8Array(MAX_MERGED_IMAGE_BYTES + 1));
  assert.equal(tooLarge.ok, false);
});

test('bytesToBinaryString converts empty, full byte range, and multi-MB buffers without stack overflow', () => {
  assert.equal(bytesToBinaryString(new Uint8Array(0)), '');

  const allBytes = new Uint8Array(256);
  for (let i = 0; i < 256; i++) allBytes[i] = i;
  const bin = bytesToBinaryString(allBytes);
  assert.equal(bin.length, 256);
  for (let i = 0; i < 256; i++) {
    assert.equal(bin.charCodeAt(i), i);
  }

  // 200 KB spans multiple 32 KB chunks and would overflow spread-call stack if unchunked
  const large = new Uint8Array(200_000);
  large.fill(0xa5);
  large[0] = 0x11;
  large[large.length - 1] = 0x99;
  const largeStr = bytesToBinaryString(large);
  assert.equal(largeStr.length, 200_000);
  assert.equal(largeStr.charCodeAt(0), 0x11);
  assert.equal(largeStr.charCodeAt(100_000), 0xa5);
  assert.equal(largeStr.charCodeAt(199_999), 0x99);
});

test('sha256Hex computes standard lowercase hex SHA-256 digests', async () => {
  assert.equal(
    await sha256Hex(new Uint8Array(0)),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  );

  const abc = new TextEncoder().encode('abc');
  assert.equal(
    await sha256Hex(abc),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});

test('APP_PARTITION_OFFSET is 0x30000 and validateAppImage enforces bounds', () => {
  assert.equal(APP_PARTITION_OFFSET, 0x30000);
  assert.equal(validateAppImage(new Uint8Array(0)).ok, false);
  assert.equal(validateAppImage(new Uint8Array(MIN_MERGED_IMAGE_BYTES - 1)).ok, false);
  assert.deepEqual(validateAppImage(new Uint8Array(MIN_MERGED_IMAGE_BYTES)), { ok: true });
});
