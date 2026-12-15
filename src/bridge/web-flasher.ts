/// <reference path="../serial/web-serial.d.ts" />
/**
 * @module web/ui/bridge/web-flasher
 *
 * Browser USB-C Blank-Board Flasher for ESP32-P4 Serial Bridge boards using `esptool-js@0.7.1`.
 * Lazy-loads `esptool-js` so it stays in a separate Vite chunk.
 */
import type { Before, IEspLoaderTerminal } from 'esptool-js';
import { isWebSerialSupported } from '../serial/web-serial-stream.ts';

export { isWebSerialSupported };

export const MIN_MERGED_IMAGE_BYTES = 0x10000; // 64 KB
export const MAX_MERGED_IMAGE_BYTES = 16 * 1024 * 1024; // 16 MB
export const APP_PARTITION_OFFSET = 0x30000;
export const DEFAULT_FLASH_BAUDRATE = 115200;
export const DEFAULT_ROM_BAUDRATE = 115200;

export type BridgeFlashMode = 'merged' | 'app';

/**
 * Case-insensitive check for ESP32-P4 chip names reported by `esptool-js` (`ESP32-P4` / `esp32p4`).
 */
export function isEsp32P4Chip(chipName: string): boolean {
  return /esp32-?p4/i.test(chipName.trim());
}

/**
 * Validates that a buffer looks like a full merged flash image (`64 KB .. 16 MB`).
 */
export function validateMergedImage(bytes: Uint8Array): { ok: true } | { ok: false; error: string } {
  if (!bytes || bytes.byteLength === 0) {
    return { ok: false, error: 'Firmware image is empty.' };
  }
  if (bytes.byteLength < MIN_MERGED_IMAGE_BYTES) {
    return {
      ok: false,
      error: 'Firmware image is smaller than 64 KB. Select a full *-merged.bin image, not an app-only binary.',
    };
  }
  if (bytes.byteLength > MAX_MERGED_IMAGE_BYTES) {
    return {
      ok: false,
      error: 'Firmware image exceeds 16 MB maximum flash size.',
    };
  }
  return { ok: true };
}

/**
 * Chunked `Uint8Array` -> binary string conversion safe for multi-MB buffers without call-stack overflow.
 */
export function bytesToBinaryString(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const chunk = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.length));
    parts.push(String.fromCharCode(...chunk));
  }
  return parts.join('');
}

/**
 * Computes lowercase hex SHA-256 digest of `bytes` using Web Crypto (`crypto.subtle.digest`).
 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy);
  const out = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < out.length; i++) {
    hex += out[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Validates that a buffer looks like an app-only `.bin` image (`64 KB .. 16 MB`).
 */
export function validateAppImage(bytes: Uint8Array): { ok: true } | { ok: false; error: string } {
  if (!bytes || bytes.byteLength === 0) {
    return { ok: false, error: 'Firmware image is empty.' };
  }
  if (bytes.byteLength < MIN_MERGED_IMAGE_BYTES) {
    return {
      ok: false,
      error: 'Firmware image is smaller than 64 KB.',
    };
  }
  if (bytes.byteLength > MAX_MERGED_IMAGE_BYTES) {
    return {
      ok: false,
      error: 'Firmware image exceeds 16 MB maximum flash size.',
    };
  }
  return { ok: true };
}

export interface FlashEsp32P4Options {
  image: Uint8Array;
  mode?: BridgeFlashMode;
  address?: number;
  expectedSha256?: string;
  baudrate?: number;
  before?: Before;
  eraseAll?: boolean;
  /** Optional pre-selected `SerialPort` (requested synchronously in a click handler). */
  port?: SerialPort;
  onStage?: (stage: string) => void;
  onProgress?: (written: number, total: number) => void;
  onLog?: (line: string) => void;
  signal?: AbortSignal;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Flashing aborted.', 'AbortError');
  }
}

/**
 * Flashes a merged `*-merged.bin` firmware image onto a blank ESP32-P4 board over USB-C Web Serial.
 * Always disconnects the `Transport` in `finally` so the serial port is released for immediate provisioning.
 */
export async function flashEsp32P4OverWebSerial(
  opts: FlashEsp32P4Options,
): Promise<{ chip: string; mac?: string }> {
  throwIfAborted(opts.signal);

  const mode: BridgeFlashMode = opts.mode ?? 'merged';
  const flashAddress = opts.address ?? (mode === 'app' ? APP_PARTITION_OFFSET : 0x0);

  const expected = opts.expectedSha256?.trim().toLowerCase();
  if (expected) {
    opts.onStage?.('Verifying firmware checksum...');
    const actual = await sha256Hex(opts.image);
    if (actual !== expected) {
      throw new Error(`Firmware SHA-256 mismatch: expected ${expected}, got ${actual}.`);
    }
  }

  const validation = mode === 'app' ? validateAppImage(opts.image) : validateMergedImage(opts.image);
  if (!validation.ok) {
    throw new Error(validation.error);
  }

  if (!isWebSerialSupported() || !navigator.serial) {
    throw new Error('Web Serial is not supported in this browser. Use Chrome, Edge, or Opera on desktop over HTTPS.');
  }

  throwIfAborted(opts.signal);
  opts.onStage?.('Loading flasher...');
  const { ESPLoader, Transport } = await import('esptool-js');

  throwIfAborted(opts.signal);
  const port = opts.port ?? await navigator.serial.requestPort();

  const emitLog = (text: string) => {
    for (const line of text.split(/\r?\n/)) {
      if (line.length > 0) opts.onLog?.(line);
    }
  };
  const terminal: IEspLoaderTerminal = {
    clean: () => {},
    writeLine: (data: string) => emitLog(data),
    write: (data: string) => emitLog(data),
  };

  const transport = new Transport(port, false);
  const onAbort = () => {
    void transport.disconnect().catch(() => {});
  };
  opts.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    throwIfAborted(opts.signal);
    opts.onStage?.('Connecting to ESP32-P4 bootloader...');
    const loader = new ESPLoader({
      transport,
      baudrate: opts.baudrate ?? DEFAULT_FLASH_BAUDRATE,
      romBaudrate: DEFAULT_ROM_BAUDRATE,
      terminal,
    });

    const chip = await loader.main(opts.before ?? 'default_reset');
    if (!isEsp32P4Chip(chip)) {
      throw new Error(`Detected ${chip}, expected ESP32-P4. Refusing to flash.`);
    }

    let mac: string | undefined;
    try {
      mac = await loader.chip.readMac(loader);
    } catch {
      mac = undefined;
    }

    throwIfAborted(opts.signal);
    if (opts.eraseAll && mode !== 'app') {
      opts.onStage?.('Erasing flash...');
      await loader.eraseFlash();
    }

    throwIfAborted(opts.signal);
    opts.onStage?.(
      mode === 'app'
        ? `Flashing app-only update at 0x${flashAddress.toString(16)}...`
        : 'Flashing merged firmware...',
    );
    await loader.writeFlash({
      fileArray: [{ data: opts.image, address: flashAddress }],
      flashSize: 'keep',
      flashMode: 'dio',
      flashFreq: 'keep',
      eraseAll: false,
      compress: true,
      reportProgress: (_idx, written, total) => opts.onProgress?.(written, total),
    });

    throwIfAborted(opts.signal);
    opts.onStage?.('Resetting board...');
    await loader.after('hard_reset');
    opts.onStage?.('Flash complete.');

    return mac ? { chip, mac } : { chip };
  } finally {
    opts.signal?.removeEventListener('abort', onAbort);
    await transport.disconnect().catch(() => {});
  }
}
