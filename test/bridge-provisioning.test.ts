import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { must } from './helpers.ts';
import type * as ProvisionShared from '../src/settings/bridge-provision/shared.tsx';

import {
  BRIDGE_ERROR_CODES,
  BridgeProvisioningError,
  buildLocalSetupHandoffUrl,
  encodeConfigureRequest,
  encodeIdentifyRequest,
  encodeInfoRequest,
  extractNdjsonLine,
  formatBridgeErrorText,
  MAX_NDJSON_LINE_BYTES,
  NdjsonReassembler,
  normalizeClaimCode,
  parseBridgeInfoResponse,
  parseConfigureResponse,
  SERVER_HOST_ERROR,
  serverHostError,
} from '../src/bridge/provisioning.ts';
import {
  BLE_OTA_WINDOW_BYTES,
  BLE_PAIRING_ERROR_MESSAGE,
  BRIDGE_BLE_CONTROL_CHAR_UUID,
  BRIDGE_BLE_NAME_PREFIX,
  BRIDGE_BLE_OTA_CHAR_UUID,
  BRIDGE_BLE_SERVICE_UUID,
  chunkBlePlainWrite,
  connectBridgeBluetooth,
  encodeBleOtaPacket,
  requestBridgeBluetoothDevice,
} from '../src/bridge/web-bluetooth.ts';
import {
  BRIDGE_UART_BAUD_RATE,
  openBridgeSerialProvisioner,
} from '../src/bridge/web-serial-prov.ts';

function makeInfoSample(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ok: true,
    deviceId: '0123456789abcdef',
    firmware: '1.7.0',
    boardVariant: 'p4-eth',
    chipRev: '3.1',
    keySource: 'ecdsa_efuse',
    configured: false,
    linked: false,
    sec2Required: false,
    identifying: false,
    bleReason: null,
    claimCode: 'A2B3-C4D5',
    features: ['local_setup_page', 'hw_ecdsa'],
    network: {
      link: 'ethernet',
      ipv4Mode: 'dhcp',
      hostname: 'dks-bridge-cdef',
      unknownNetField: 42,
    },
    server: {
      host: '',
      stage: 'no_network',
      state: 'unknown',
      unknownSrvField: 'extra',
    },
    serialReady: true,
    unknownTopField: { nested: true },
    ...overrides,
  };
}

test('NDJSON encoders, CP-5 carrier rules, baudRate refusal, and wifiClear support', () => {
  assert.equal(encodeInfoRequest(), '{"op":"info"}\n');
  assert.equal(encodeIdentifyRequest(), '{"op":"identify"}\n');
  assert.equal(encodeIdentifyRequest(15), '{"op":"identify","seconds":15}\n');
  assert.throws(
    () => encodeIdentifyRequest(0),
    (err: unknown) => err instanceof BridgeProvisioningError && err.code === 'field_not_allowed',
  );

  // Refuses baudRate and removed serverUrl on every carrier
  for (const carrier of ['ble', 'serial', 'lan', 'lan_sec2'] as const) {
    assert.throws(
      () =>
        encodeConfigureRequest({ serverHost: 'gate.example.com', baudRate: 19200 }, carrier, [
          'wifi',
        ]),
      (err: unknown) =>
        err instanceof BridgeProvisioningError &&
        err.code === 'field_not_allowed' &&
        err.field === 'baudRate',
    );
    assert.throws(
      () =>
        encodeConfigureRequest(
          { serverUrl: 'wss://gate.example.com/api/bridge/v1' } as Record<string, unknown>,
          carrier,
          ['wifi'],
        ),
      (err: unknown) =>
        err instanceof BridgeProvisioningError &&
        err.code === 'field_not_allowed' &&
        err.field === 'serverUrl',
    );
  }

  // Refuses Wi-Fi fields when !features.includes('wifi') (p4-eth)
  for (const wifiPayload of [
    { wifiSsid: 'SiteWifi' },
    { wifiPass: 'supersecret' },
    { wifiClear: true },
  ]) {
    assert.throws(
      () => encodeConfigureRequest(wifiPayload, 'serial', ['local_setup_page']),
      (err: unknown) => err instanceof BridgeProvisioningError && err.code === 'field_not_allowed',
    );
  }

  // Refuses Wi-Fi fields on plain LAN HTTP even on p4-wifi6
  assert.throws(
    () =>
      encodeConfigureRequest({ wifiSsid: 'SiteWifi', wifiPass: 'supersecret' }, 'lan', ['wifi']),
    (err: unknown) =>
      err instanceof BridgeProvisioningError &&
      err.code === 'field_not_allowed' &&
      err.field === 'wifiSsid',
  );

  // Allows wifiSsid, wifiPass, wifiClear on p4-wifi6 over ble, serial, and lan_sec2
  const wifiClearBle = encodeConfigureRequest({ wifiClear: true, hostname: 'gate-north' }, 'ble', [
    'wifi',
    'ble',
  ]);
  assert.equal(wifiClearBle, '{"op":"configure","wifiClear":true,"hostname":"gate-north"}\n');

  const wifiSerial = encodeConfigureRequest(
    { serverHost: 'gate.example.com', wifiSsid: 'SiteWifi', wifiPass: 'password123' },
    'serial',
    ['wifi'],
  );
  assert.equal(
    wifiSerial,
    '{"op":"configure","serverHost":"gate.example.com","wifiSsid":"SiteWifi","wifiPass":"password123"}\n',
  );
});

test('PC-5 / DC-27 info parser handles p4-eth, p4-wifi6, linked vs unlinked claimCode, and unknown fields', () => {
  const ethUnlinked = parseBridgeInfoResponse(makeInfoSample());
  assert.equal(ethUnlinked.boardVariant, 'p4-eth');
  assert.equal(ethUnlinked.chipRev, '3.1');
  assert.equal(ethUnlinked.keySource, 'ecdsa_efuse');
  assert.equal(ethUnlinked.linked, false);
  assert.equal(ethUnlinked.sec2Required, false);
  assert.equal(ethUnlinked.claimCode, 'A2B3-C4D5');
  assert.equal(ethUnlinked.serialReady, true);

  const wifiLinked = parseBridgeInfoResponse(
    makeInfoSample({
      boardVariant: 'p4-wifi6',
      keySource: 'nvs_sw',
      configured: true,
      linked: true,
      sec2Required: true,
      bleReason: 'offline',
      claimCode: 'SHOULD-BE-IGNORED',
      features: ['wifi', 'ble', 'local_setup_page'],
      network: { link: 'wifi', ipv4Mode: 'static', hostname: 'gate-wifi' },
      server: { host: 'gate.example.com', stage: 'connected', state: 'assigned' },
    }),
  );
  assert.equal(wifiLinked.boardVariant, 'p4-wifi6');
  assert.equal(wifiLinked.keySource, 'nvs_sw');
  assert.equal(wifiLinked.linked, true);
  assert.equal(wifiLinked.sec2Required, true);
  assert.equal(wifiLinked.bleReason, 'offline');
  assert.equal(wifiLinked.claimCode, undefined);
  assert.equal(wifiLinked.network.link, 'wifi');
  assert.equal(wifiLinked.server.state, 'assigned');

  const cfg = parseConfigureResponse({
    ok: true,
    op: 'configure',
    configured: true,
    restart: true,
    extra: 1,
  });
  assert.equal(cfg.configured, true);
  assert.equal(cfg.restart, true);
});

test('Every PC-15 error code maps to its CP-7 human-readable text and BridgeProvisioningError', () => {
  const expected: Record<string, string> = {
    invalid_json: 'The bridge could not read the request.',
    unknown_op: "The bridge's firmware does not support this.",
    field_not_allowed: 'That field cannot be set this way.',
    invalid_server_host: 'The server address is not valid.',
    invalid_hostname: 'Use 1 to 32 characters: lowercase letters, digits and hyphens.',
    invalid_ipv4: 'Enter a valid IPv4 address.',
    invalid_wifi: 'Check the network name and password (8 to 63 characters, or 64 hex digits).',
    save_failed: 'The bridge could not save the setting.',
    request_too_large: 'The request is too large.',
    internal_error: 'The bridge reported an internal error.',
    session_open:
      'The gate is being read or written through this bridge right now. Try again when that has finished.',
    busy: 'The bridge is busy with a radio command or is about to restart. Try again in a moment.',
    auth_required:
      'This bridge is linked to a server. Sign in with a one-time grant or the offline local user first.',
    auth_locked_out: 'Too many failed local sign-in attempts. Wait a minute and try again.',
    sec2_auth_failed:
      'Local sign-in failed. Check that the grant or offline local user is current and try again.',
    sec2_session_expired:
      'The local sign-in session timed out after 5 minutes of inactivity. Start a new session.',
    sec2_invalid_payload: 'The bridge could not read the encrypted request. Sign in again.',
    host_not_allowed: 'The bridge refused the request (host_not_allowed).',
    origin_not_allowed: 'The bridge refused the request (origin_not_allowed).',
    missing_header: 'The bridge refused the request (missing_header).',
    unsupported_media_type: 'The bridge refused the request (unsupported_media_type).',
  };

  assert.equal(BRIDGE_ERROR_CODES.length, Object.keys(expected).length);
  for (const code of BRIDGE_ERROR_CODES) {
    assert.equal(formatBridgeErrorText(code), expected[code], `Mismatch for PC-15 code ${code}`);
    assert.throws(
      () => parseBridgeInfoResponse({ ok: false, error: code }),
      (err: unknown) =>
        err instanceof BridgeProvisioningError &&
        err.code === code &&
        err.message === expected[code],
    );
  }

  assert.throws(
    () => parseConfigureResponse({ ok: false, error: 'field_not_allowed', field: 'wifiPass' }),
    (err: unknown) =>
      err instanceof BridgeProvisioningError &&
      err.code === 'field_not_allowed' &&
      err.field === 'wifiPass' &&
      err.message === 'wifiPass cannot be set this way.',
  );
});

test('NdjsonReassembler enforces 2,048-byte cap and handles fragmented chunks; extractNdjsonLine skips console lines', () => {
  const reassembler = new NdjsonReassembler();
  const enc = new TextEncoder();

  const logLines = reassembler.push(enc.encode('I (102) boot: ESP-IDF v6.1.1\r\n'));
  assert.deepEqual(logLines, ['I (102) boot: ESP-IDF v6.1.1']);
  assert.equal(extractNdjsonLine(must(logLines[0])), null);
  assert.deepEqual(reassembler.push(enc.encode('dks> ')), []);
  assert.deepEqual(reassembler.push(enc.encode('{"ok":true,')), []);
  const completed = reassembler.push(enc.encode('"op":"identify"}\n'));
  assert.deepEqual(completed, ['dks> {"ok":true,"op":"identify"}']);
  assert.equal(extractNdjsonLine(must(completed[0])), '{"ok":true,"op":"identify"}');
  assert.equal(extractNdjsonLine('I (102) prov: ready'), null);
  assert.equal(extractNdjsonLine('dks> status'), null);
  assert.equal(extractNdjsonLine('Claim Code: A2B3-C4D5'), null);

  // Exact 2,048-byte line passes
  const exact = 'a'.repeat(MAX_NDJSON_LINE_BYTES);
  assert.deepEqual(reassembler.push(`${exact}\n`), [exact]);

  // 2,049-byte line fails with request_too_large
  const tooLong = 'b'.repeat(MAX_NDJSON_LINE_BYTES + 1);
  assert.throws(
    () => reassembler.push(tooLong),
    (err: unknown) => err instanceof BridgeProvisioningError && err.code === 'request_too_large',
  );
});

test('normalizeClaimCode enforces Crockford Base32 XXXX-XXXX and excludes I, L, O, U', () => {
  assert.equal(normalizeClaimCode('a2b3c4d5'), 'A2B3-C4D5');
  assert.equal(normalizeClaimCode(' A2B3 - C4D5 '), 'A2B3-C4D5');
  assert.equal(normalizeClaimCode('A2B3I4D5'), null);
  assert.equal(normalizeClaimCode('A2B3L4D5'), null);
  assert.equal(normalizeClaimCode('A2B3O4D5'), null);
  assert.equal(normalizeClaimCode('A2B3U4D5'), null);
  assert.equal(normalizeClaimCode('A2B3-C4D'), null);
});

test('buildLocalSetupHandoffUrl validates IPv4 / .local / LAN hosts and DC-1 bridgeHost', () => {
  assert.equal(
    buildLocalSetupHandoffUrl('192.168.1.50', 'gate.example.com'),
    'http://192.168.1.50/?serverHost=gate.example.com',
  );
  assert.equal(
    buildLocalSetupHandoffUrl('DKS-Bridge-1234.local', 'GATE.example.com:443'),
    'http://dks-bridge-1234.local/?serverHost=gate.example.com',
  );
  assert.equal(
    buildLocalSetupHandoffUrl('192.168.1.50', 'gate.example.com.'),
    'http://192.168.1.50/?serverHost=gate.example.com',
  );

  for (const badHost of [
    '',
    'http://192.168.1.50',
    '192.168.1.999',
    '999.1.2.3',
    'bad host',
    'host/path',
    'user@192.168.1.1',
  ]) {
    assert.throws(
      () => buildLocalSetupHandoffUrl(badHost, 'gate.example.com'),
      (err: unknown) => err instanceof BridgeProvisioningError,
      `Expected bad host "${badHost}" to be rejected`,
    );
  }

  for (const badServerHost of [
    '',
    'wss://gate.example.com/api/bridge/v1',
    'https://gate.example.com',
    'gate.example.com:8443',
    'gate.example.com/path',
    'user@gate.example.com',
    'a'.repeat(128),
    `${'a'.repeat(127)}.:443`,
  ]) {
    assert.throws(
      () => buildLocalSetupHandoffUrl('192.168.1.50', badServerHost),
      (err: unknown) =>
        err instanceof BridgeProvisioningError && err.code === 'invalid_server_host',
      `Expected bad bridgeHost "${badServerHost}" to be rejected`,
    );
  }
});

test('serverHostError rejects full URLs and invalid authorities while allowing empty or valid DC-1 hosts', () => {
  assert.equal(serverHostError(''), undefined);
  assert.equal(serverHostError('   '), undefined);
  assert.equal(serverHostError('gate.example.com'), undefined);
  assert.equal(serverHostError('gate.example.com:443'), undefined);
  assert.equal(serverHostError('gate.example.com.'), undefined);

  for (const invalid of [
    'wss://gate.example.com/api/bridge/v1',
    'https://gate.example.com',
    'gate.example.com:8443',
    'gate.example.com/path',
    'user@gate.example.com',
  ]) {
    assert.equal(
      serverHostError(invalid),
      SERVER_HOST_ERROR,
      `Expected "${invalid}" to be rejected`,
    );
  }
});

test('chunkBlePlainWrite splits into <= 20-byte chunks with trailing newline and Web Bluetooth session handles info, notify reassembly, and sec2Required', async () => {
  const chunks = chunkBlePlainWrite('{"op":"configure","hostname":"bridge-north-01"}');
  assert.ok(chunks.length >= 3);
  for (const c of chunks) {
    assert.ok(c.byteLength <= 20);
  }
  const lastChunk = must(chunks[chunks.length - 1]);
  assert.equal(lastChunk[lastChunk.byteLength - 1], 0x0a);

  // Verify requestBridgeBluetoothDevice calls navigator.bluetooth.requestDevice synchronously with CP-2 filter
  const origBluetooth = (navigator as { bluetooth?: Bluetooth }).bluetooth;
  let capturedRequestOpts: RequestDeviceOptions | undefined;
  const fakeDeviceStub = {
    id: 'dev-1',
    name: 'DKS-Bridge-CDEF',
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
  };
  Object.defineProperty(navigator, 'bluetooth', {
    configurable: true,
    value: {
      requestDevice(opts: RequestDeviceOptions) {
        capturedRequestOpts = opts;
        return Promise.resolve(fakeDeviceStub);
      },
    },
  });
  try {
    const dev = await requestBridgeBluetoothDevice();
    assert.equal(dev.name, 'DKS-Bridge-CDEF');
    assert.deepEqual(capturedRequestOpts, {
      filters: [{ namePrefix: BRIDGE_BLE_NAME_PREFIX }],
      optionalServices: [BRIDGE_BLE_SERVICE_UUID],
    });
  } finally {
    Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: origBluetooth });
  }

  // Mock BluetoothDevice for connectBridgeBluetooth (unlinked -> configure; linked -> sec2Required)
  const makeMockBleDevice = (
    infoPayload: Record<string, unknown>,
    failWithPairingError = false,
  ) => {
    const deviceEvents = new EventTarget();
    const charEvents = new EventTarget();
    const writtenChunks: Uint8Array[] = [];
    const dec = new TextDecoder();
    const enc = new TextEncoder();
    let rxAcc = '';
    let connected = false;
    let notificationsStarted = false;

    const emitNotifyChunks = (json: string) => {
      const bytes = enc.encode(`${json}\n`);
      const slices: Uint8Array[] = [];
      for (let i = 0; i < bytes.byteLength; i += 17) {
        slices.push(bytes.subarray(i, Math.min(i + 17, bytes.byteLength)).slice());
      }
      queueMicrotask(() => {
        for (const slice of slices) {
          char.value = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
          charEvents.dispatchEvent(new Event('characteristicvaluechanged'));
        }
      });
    };

    const char: BluetoothRemoteGATTCharacteristic & { value?: DataView } = {
      uuid: BRIDGE_BLE_CONTROL_CHAR_UUID,
      value: undefined,
      addEventListener: charEvents.addEventListener.bind(charEvents),
      removeEventListener: charEvents.removeEventListener.bind(charEvents),
      dispatchEvent: charEvents.dispatchEvent.bind(charEvents),
      readValue() {
        return Promise.resolve(new DataView(new ArrayBuffer(0)));
      },
      startNotifications() {
        notificationsStarted = true;
        return Promise.resolve(char);
      },
      stopNotifications() {
        notificationsStarted = false;
        return Promise.resolve(char);
      },
      async writeValue(val: BufferSource) {
        if (char.writeValueWithResponse) await char.writeValueWithResponse(val);
      },
      writeValueWithResponse(val: BufferSource) {
        if (failWithPairingError) {
          const err = new Error('Pairing cancelled');
          err.name = 'NotAllowedError';
          return Promise.reject(err);
        }
        assert.equal(
          notificationsStarted,
          true,
          'startNotifications must be called before writing',
        );
        const view = ArrayBuffer.isView(val)
          ? new Uint8Array(val.buffer, val.byteOffset, val.byteLength)
          : new Uint8Array(val);
        assert.ok(view.byteLength <= 20, 'BLE plain write chunk must be <= 20 bytes');
        writtenChunks.push(view.slice());
        rxAcc += dec.decode(view);
        if (rxAcc.endsWith('\n')) {
          const req = JSON.parse(rxAcc.trim()) as { op: string };
          rxAcc = '';
          if (req.op === 'info') {
            emitNotifyChunks(JSON.stringify(infoPayload));
          } else if (req.op === 'configure') {
            emitNotifyChunks(
              JSON.stringify({ ok: true, op: 'configure', configured: true, restart: true }),
            );
          }
        }
        return Promise.resolve();
      },
    };

    const gatt: BluetoothRemoteGATTServer = {
      get device() {
        return device;
      },
      get connected() {
        return connected;
      },
      connect() {
        connected = true;
        return Promise.resolve(gatt);
      },
      disconnect() {
        connected = false;
      },
      getPrimaryService(uuid: string) {
        assert.equal(uuid, BRIDGE_BLE_SERVICE_UUID);
        return Promise.resolve({
          uuid,
          getCharacteristic(charUuid: string) {
            assert.equal(charUuid, BRIDGE_BLE_CONTROL_CHAR_UUID);
            return Promise.resolve(char);
          },
        });
      },
    };

    const device: BluetoothDevice = {
      id: 'ble-1',
      name: 'DKS-Bridge-CDEF',
      gatt,
      addEventListener: deviceEvents.addEventListener.bind(deviceEvents),
      removeEventListener: deviceEvents.removeEventListener.bind(deviceEvents),
      dispatchEvent: deviceEvents.dispatchEvent.bind(deviceEvents),
    };

    return { device, writtenChunks };
  };

  // Unlinked p4-wifi6 BLE session
  const unlinked = makeMockBleDevice(
    makeInfoSample({
      boardVariant: 'p4-wifi6',
      features: ['wifi', 'ble', 'local_setup_page'],
      bleReason: 'unlinked',
    }),
  );
  const session = await connectBridgeBluetooth(unlinked.device, { commandTimeoutMs: 1000 });
  assert.equal(session.sec2Required, false);
  assert.equal(session.info.claimCode, 'A2B3-C4D5');
  const res = await session.configure({ wifiSsid: 'SiteWifi', wifiPass: 'password123' });
  assert.equal(res.restart, true);
  await session.close();

  // Linked p4-wifi6 BLE session surfaces sec2Required cleanly
  const linked = makeMockBleDevice(
    makeInfoSample({
      boardVariant: 'p4-wifi6',
      linked: true,
      sec2Required: true,
      claimCode: undefined,
      features: ['wifi', 'ble', 'local_setup_page'],
    }),
  );
  const linkedSession = await connectBridgeBluetooth(linked.device, { commandTimeoutMs: 1000 });
  assert.equal(linkedSession.sec2Required, true);
  assert.equal(linkedSession.info.claimCode, undefined);
  await assert.rejects(
    () => linkedSession.configure({ serverHost: 'gate.example.com' }),
    (err: unknown) => err instanceof BridgeProvisioningError && err.code === 'auth_required',
  );
  await linkedSession.close();

  // Pairing error maps to CP-3 text
  const pairingFail = makeMockBleDevice(makeInfoSample(), true);
  await assert.rejects(
    () => connectBridgeBluetooth(pairingFail.device, { commandTimeoutMs: 1000 }),
    (err: unknown) => err instanceof Error && err.message === BLE_PAIRING_ERROR_MESSAGE,
  );
});

test('web-serial-prov opens 115200 8N1, de-asserts DTR/RTS before any read/write, skips console logs, retries boot banner, and extracts deviceId + claimCode', async () => {
  const opLog: string[] = [];
  const openCalls: SerialOptions[] = [];
  const signalCalls: SerialOutputSignals[] = [];
  let rxController: ReadableStreamDefaultController<Uint8Array> | null = null;
  let readable: ReadableStream<Uint8Array> | null = null;
  let writable: WritableStream<Uint8Array> | null = null;
  let infoAttempts = 0;
  let readerLocked = false;
  let writerLocked = false;

  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const events = new EventTarget();
  let rxLineBuf = '';

  const pushText = (text: string) => {
    rxController?.enqueue(enc.encode(text));
  };

  const port: SerialPort = {
    onconnect: null,
    ondisconnect: null,
    get readable() {
      opLog.push('get_readable');
      return readable;
    },
    get writable() {
      opLog.push('get_writable');
      return writable;
    },
    getInfo() {
      return { usbVendorId: 0x1a86, usbProductId: 0x55d3 };
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    open(opts: SerialOptions) {
      opLog.push('open');
      openCalls.push(opts);
      const rawReadable = new ReadableStream<Uint8Array>({
        start(ctrl) {
          rxController = ctrl;
        },
      });
      const origGetReader = rawReadable.getReader.bind(rawReadable);
      rawReadable.getReader = ((...args: unknown[]) => {
        opLog.push('getReader');
        readerLocked = true;
        const reader = (
          origGetReader as (...a: unknown[]) => ReadableStreamDefaultReader<Uint8Array>
        )(...args);
        const origRelease = reader.releaseLock.bind(reader);
        reader.releaseLock = () => {
          readerLocked = false;
          origRelease();
        };
        return reader;
      }) as typeof rawReadable.getReader;
      readable = rawReadable;

      const rawWritable = new WritableStream<Uint8Array>({
        write(chunk) {
          opLog.push('write');
          rxLineBuf += dec.decode(chunk);
          if (rxLineBuf.endsWith('\n')) {
            const req = JSON.parse(rxLineBuf.trim()) as { op: string; seconds?: number };
            rxLineBuf = '';
            if (req.op === 'info') {
              infoAttempts++;
              if (infoAttempts === 1) {
                // Simulate boot banner / garbage on first attempt
                pushText(
                  'ESP-ROM:esp32p4-2024\r\nI (12) boot: loading...\r\n{corrupt-boot-garbage}\n',
                );
              } else {
                pushText('I (145) prov: ready\r\ndks> ');
                pushText(
                  `${JSON.stringify(makeInfoSample({ boardVariant: 'p4-eth', claimCode: '9X8Y-7Z6W' }))}\n`,
                );
              }
            } else if (req.op === 'configure') {
              pushText(
                `${JSON.stringify({ ok: true, op: 'configure', configured: true, restart: true })}\n`,
              );
            } else if (req.op === 'identify') {
              pushText(`${JSON.stringify({ ok: true, op: 'identify' })}\n`);
            }
          }
        },
      });
      const origGetWriter = rawWritable.getWriter.bind(rawWritable);
      rawWritable.getWriter = () => {
        opLog.push('getWriter');
        writerLocked = true;
        const writer = origGetWriter();
        const origRelease = writer.releaseLock.bind(writer);
        writer.releaseLock = () => {
          writerLocked = false;
          origRelease();
        };
        return writer;
      };
      writable = rawWritable;
      return Promise.resolve();
    },
    setSignals(signals?: SerialOutputSignals) {
      opLog.push('setSignals');
      if (signals) signalCalls.push(signals);
      return Promise.resolve();
    },
    getSignals() {
      return Promise.resolve({
        dataCarrierDetect: false,
        clearToSend: false,
        ringIndicator: false,
        dataSetReady: false,
      });
    },
    close() {
      opLog.push('close');
      readable = null;
      writable = null;
      return Promise.resolve();
    },
  };

  const prov = await openBridgeSerialProvisioner(port, {
    commandTimeoutMs: 500,
    bootRetryDelayMs: 10,
    infoBootRetries: 2,
  });

  // Verify 115200 8N1 flowControl: 'none'
  assert.equal(openCalls.length, 1);
  assert.deepEqual(openCalls[0], {
    baudRate: BRIDGE_UART_BAUD_RATE,
    dataBits: 8,
    stopBits: 1,
    parity: 'none',
    flowControl: 'none',
    bufferSize: 16384,
  });

  // CRITICAL (C-10 / PC-3): setSignals({ dataTerminalReady: false, requestToSend: false }) immediately after open() before any read or write
  assert.equal(opLog[0], 'open');
  assert.equal(opLog[1], 'setSignals');
  assert.deepEqual(signalCalls, [{ dataTerminalReady: false, requestToSend: false }]);
  assert.ok(opLog.indexOf('setSignals') < opLog.indexOf('getReader'));
  assert.ok(opLog.indexOf('setSignals') < opLog.indexOf('getWriter'));

  // First info() retries past boot garbage and skips human console lines
  const info = await prov.info();
  assert.equal(infoAttempts, 2);
  assert.equal(info.deviceId, '0123456789abcdef');
  assert.equal(info.claimCode, '9X8Y-7Z6W');
  assert.equal(info.boardVariant, 'p4-eth');

  // Rejects Wi-Fi fields on p4-eth
  await assert.rejects(
    () => prov.configure({ wifiSsid: 'SiteWifi' }, info.features),
    (err: unknown) => err instanceof BridgeProvisioningError && err.code === 'field_not_allowed',
  );

  // Valid configure & identify round-trip
  const cfg = await prov.configure({ serverHost: 'gate.example.com' }, info.features);
  assert.equal(cfg.configured, true);
  assert.equal(cfg.restart, true);

  const idRes = await prov.identify(10);
  assert.equal(idRes.ok, true);

  // Never asserted DTR/RTS afterwards
  assert.equal(signalCalls.length, 1);

  await prov.close();
  assert.equal(readerLocked, false);
  assert.equal(writerLocked, false);
  assert.equal(opLog[opLog.length - 1], 'close');
});

test('BLE GATT OTA streams uint32_le offset packets, awaits 16KB window acks, and calls ota_finish', async () => {
  assert.equal(BRIDGE_BLE_OTA_CHAR_UUID, 'd9a40003-7b3c-4f2e-9a1d-6c8e5f102b00');

  const samplePkt = encodeBleOtaPacket(0x01020304, new Uint8Array([0xaa, 0xbb]));
  assert.deepEqual(samplePkt, new Uint8Array([0x04, 0x03, 0x02, 0x01, 0xaa, 0xbb]));

  const te = new TextEncoder();
  const td = new TextDecoder();
  const ctrlListeners = new Set<(e: Event) => void>();
  const otaListeners = new Set<(e: Event) => void>();
  let ctrlRx = '';
  const controlOps: Record<string, unknown>[] = [];
  const otaPackets: Uint8Array[] = [];
  let otaNotificationsStarted = false;

  const emitCtrlJson = (obj: Record<string, unknown>) => {
    const bytes = te.encode(`${JSON.stringify(obj)}\n`);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (const fn of ctrlListeners) fn({ target: { value: view } } as unknown as Event);
  };

  const emitOtaJson = (obj: Record<string, unknown>) => {
    const bytes = te.encode(JSON.stringify(obj));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (const fn of otaListeners) fn({ target: { value: view } } as unknown as Event);
  };

  const controlChar: BluetoothRemoteGATTCharacteristic = {
    uuid: BRIDGE_BLE_CONTROL_CHAR_UUID,
    addEventListener(type: string, fn: EventListenerOrEventListenerObject) {
      if (type === 'characteristicvaluechanged' && typeof fn === 'function') ctrlListeners.add(fn);
    },
    removeEventListener(type: string, fn: EventListenerOrEventListenerObject) {
      if (type === 'characteristicvaluechanged' && typeof fn === 'function')
        ctrlListeners.delete(fn);
    },
    dispatchEvent: () => true,
    startNotifications() {
      return Promise.resolve(controlChar);
    },
    stopNotifications() {
      return Promise.resolve(controlChar);
    },
    readValue() {
      return Promise.resolve(new DataView(new ArrayBuffer(0)));
    },
    writeValue() {
      return Promise.resolve();
    },
    writeValueWithResponse(buf: BufferSource) {
      const u8 =
        buf instanceof ArrayBuffer
          ? new Uint8Array(buf)
          : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      ctrlRx += td.decode(u8);
      if (ctrlRx.endsWith('\n')) {
        const cmd = JSON.parse(ctrlRx.trim()) as Record<string, unknown>;
        ctrlRx = '';
        controlOps.push(cmd);
        if (cmd.op === 'info') {
          emitCtrlJson(makeInfoSample({ boardVariant: 'p4-wifi6', features: ['wifi', 'ble'] }));
        } else if (cmd.op === 'ota_begin') {
          emitCtrlJson({ ok: true, uploadToken: 'tok1', maxChunk: 496 });
        } else if (cmd.op === 'ota_finish') {
          emitCtrlJson({ ok: true, restarting: true });
        } else if (cmd.op === 'ota_abort') {
          emitCtrlJson({ ok: true });
        }
      }
      return Promise.resolve();
    },
  };

  let receivedBytes = 0;
  let lastWindow = 0;
  const totalImageBytes = BLE_OTA_WINDOW_BYTES + 100; // forces 1st window ack + EOF ack

  const otaChar: BluetoothRemoteGATTCharacteristic = {
    uuid: BRIDGE_BLE_OTA_CHAR_UUID,
    addEventListener(type: string, fn: EventListenerOrEventListenerObject) {
      if (type === 'characteristicvaluechanged' && typeof fn === 'function') otaListeners.add(fn);
    },
    removeEventListener(type: string, fn: EventListenerOrEventListenerObject) {
      if (type === 'characteristicvaluechanged' && typeof fn === 'function')
        otaListeners.delete(fn);
    },
    dispatchEvent: () => true,
    startNotifications() {
      otaNotificationsStarted = true;
      return Promise.resolve(otaChar);
    },
    stopNotifications() {
      otaNotificationsStarted = false;
      return Promise.resolve(otaChar);
    },
    readValue() {
      return Promise.resolve(new DataView(new ArrayBuffer(0)));
    },
    writeValue() {
      return Promise.resolve();
    },
    writeValueWithoutResponse(buf: BufferSource) {
      const u8 =
        buf instanceof ArrayBuffer
          ? new Uint8Array(buf)
          : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      otaPackets.push(new Uint8Array(u8));
      const offset =
        (must(u8[0]) | (must(u8[1]) << 8) | (must(u8[2]) << 16) | (must(u8[3]) << 24)) >>> 0;
      assert.equal(offset, receivedBytes);
      receivedBytes += u8.byteLength - 4;
      const nextWindow = Math.floor(receivedBytes / BLE_OTA_WINDOW_BYTES);
      if (nextWindow !== lastWindow || receivedBytes >= totalImageBytes) {
        lastWindow = nextWindow;
        queueMicrotask(() => emitOtaJson({ ok: true, offset: receivedBytes }));
      }
      return Promise.resolve();
    },
  };

  const gattServer: BluetoothRemoteGATTServer = {
    device: null as unknown as BluetoothDevice,
    connected: true,
    connect() {
      return Promise.resolve(gattServer);
    },
    disconnect() {},
    getPrimaryService() {
      return Promise.resolve({
        uuid: BRIDGE_BLE_SERVICE_UUID,
        getCharacteristic(uuid: string) {
          if (uuid === BRIDGE_BLE_CONTROL_CHAR_UUID) return Promise.resolve(controlChar);
          if (uuid === BRIDGE_BLE_OTA_CHAR_UUID) return Promise.resolve(otaChar);
          return Promise.reject(new Error(`Unknown char ${uuid}`));
        },
      });
    },
  };

  const device: BluetoothDevice = {
    id: 'ble-ota-1',
    name: `${BRIDGE_BLE_NAME_PREFIX}wifi6`,
    gatt: gattServer,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
  };
  (gattServer as { device: BluetoothDevice }).device = device;

  const session = await connectBridgeBluetooth(device, { commandTimeoutMs: 1000, chunkBytes: 256 });
  const image = new Uint8Array(totalImageBytes);
  for (let i = 0; i < image.length; i++) image[i] = i & 0xff;

  const progressUpdates: number[] = [];
  await session.flashOta(image, 'p4-wifi6', (p) => progressUpdates.push(p.percent));

  assert.equal(otaNotificationsStarted, false);
  assert.equal(receivedBytes, totalImageBytes);
  assert.ok(otaPackets.length > 1);
  assert.equal(progressUpdates[progressUpdates.length - 1], 100);
  assert.equal(controlOps[1]?.op, 'ota_begin');
  assert.equal(controlOps[1]?.boardVariant, 'p4-wifi6');
  assert.equal(controlOps[1]?.size, totalImageBytes);
  assert.equal(typeof controlOps[1]?.sha256, 'string');
  assert.equal((controlOps[1]?.sha256 as string).length, 64);
  assert.equal(controlOps[2]?.op, 'ota_finish');

  await session.abortOta();
  assert.equal(controlOps[3]?.op, 'ota_abort');
  await session.close();
});

test('buildPayloadFromDraft and hasConfigChanges normalize equivalent DC-1 server hosts', async (t) => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const server = await createServer({
    configFile: false,
    root,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
    ssr: { noExternal: ['material'] },
    plugins: [
      {
        name: 'test-viewport',
        load(id) {
          if (id === join(root, 'src/phone.ts')) {
            return 'export const usePhone = () => false;';
          }
          return undefined;
        },
      },
    ],
  });
  t.after(() => server.close());
  const { buildPayloadFromDraft, hasConfigChanges } = (await server.ssrLoadModule(
    '/src/settings/bridge-provision/shared.tsx',
  )) as typeof ProvisionShared;

  const info: Parameters<typeof hasConfigChanges>[1] = {
    deviceId: 'p4-test',
    firmware: '1.18.1',
    boardVariant: 'p4-eth',
    chipRev: '3.0',
    keySource: 'nvs_sw',
    features: ['serverHost'],
    configured: true,
    linked: true,
    sec2Required: false,
    network: { link: 'ethernet', ipv4Mode: 'dhcp', hostname: 'gate-bridge' },
    server: { host: 'bridge.example.test', stage: 'connected', state: 'assigned' },
    serialReady: true,
  };
  const draft = {
    serverHost: '  Bridge.Example.Test.:443  ',
    hostname: 'gate-bridge',
    ethUseStatic: false,
    ethIp: '',
    ethNetmask: '',
    ethGateway: '',
    ethDns: '',
    wifiSsid: '',
    wifiPass: '',
    wifiClear: false,
  };

  assert.equal(hasConfigChanges(draft, info, false), false);
  assert.equal(buildPayloadFromDraft(draft, false).serverHost, 'bridge.example.test');
  assert.throws(
    () => buildPayloadFromDraft({ ...draft, serverHost: 'https://bad.example.test' }, false),
    (err: unknown) =>
      err instanceof Error &&
      err.name === 'BridgeProvisioningError' &&
      'code' in err &&
      err.code === 'invalid_server_host',
  );
});
