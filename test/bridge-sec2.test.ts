import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { must } from './helpers.ts';
import {
  bigIntToBytes,
  bytesToBigInt,
  createSec2ClientHandshake,
  decodeSec2SessionMessage,
  encodeSec2Cmd0,
  encodeSec2Cmd1,
  modPow,
  Sec2Cipher,
  SRP_BYTE_LEN,
  SRP_G_3072,
  SRP_N_3072,
  takeAndIncrementSec2Nonce,
} from '../src/bridge/sec2.ts';
import {
  BleSec2FrameReassembler,
  BLE_CHAN_SEC2_CMD,
  BLE_CHAN_SEC2_SESSION,
  BRIDGE_BLE_CONTROL_CHAR_UUID,
  BRIDGE_BLE_INFO_CHAR_UUID,
  BRIDGE_BLE_SERVICE_UUID,
  chunkBleBytes,
  connectBridgeBluetooth,
  encodeBleSec2Frame,
} from '../src/bridge/web-bluetooth.ts';

function nodeSha512(...parts: (Uint8Array | string)[]): Buffer {
  const h = crypto.createHash('sha512');
  for (const p of parts) {
    h.update(typeof p === 'string' ? Buffer.from(p, 'utf8') : p);
  }
  return h.digest();
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

function encodeVarint(n: number): Uint8Array {
  let v = n >>> 0;
  const out: number[] = [];
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v & 0x7f);
  return new Uint8Array(out);
}

function encodeBytesField(fieldNum: number, data: Uint8Array): Uint8Array {
  return concatBytes(encodeVarint((fieldNum << 3) | 2), encodeVarint(data.byteLength), data);
}

function encodeEnumField(fieldNum: number, value: number): Uint8Array {
  if (value === 0) return new Uint8Array(0);
  return concatBytes(encodeVarint(fieldNum << 3), encodeVarint(value));
}

function encodeSec2Resp0(
  status: number,
  devicePubkey: Uint8Array,
  deviceSalt: Uint8Array,
): Uint8Array {
  const sr0 = concatBytes(
    encodeEnumField(1, status),
    encodeBytesField(2, devicePubkey),
    encodeBytesField(3, deviceSalt),
  );
  const sec2 = concatBytes(encodeEnumField(1, 1), encodeBytesField(21, sr0));
  return concatBytes(encodeEnumField(2, 2), encodeBytesField(12, sec2));
}

function encodeSec2Resp1(
  status: number,
  deviceProof: Uint8Array,
  deviceNonce: Uint8Array,
): Uint8Array {
  const sr1 = concatBytes(
    encodeEnumField(1, status),
    encodeBytesField(2, deviceProof),
    encodeBytesField(3, deviceNonce),
  );
  const sec2 = concatBytes(encodeEnumField(1, 3), encodeBytesField(23, sr1));
  return concatBytes(encodeEnumField(2, 2), encodeBytesField(12, sec2));
}

function computeSrpVerifier(username: string, password: string, salt: Uint8Array): Uint8Array {
  const inner = nodeSha512(`${username}:${password}`);
  const x = bytesToBigInt(nodeSha512(salt, inner));
  const v = modPow(SRP_G_3072, x, SRP_N_3072);
  return bigIntToBytes(v, SRP_BYTE_LEN);
}

function makeServerSrp(
  username: string,
  password: string,
  fixed?: { salt: Uint8Array; b: bigint; nonce: Uint8Array },
) {
  const salt = fixed?.salt ?? crypto.randomBytes(16);
  const inner = nodeSha512(`${username}:${password}`);
  const x = bytesToBigInt(nodeSha512(salt, inner));
  const v = modPow(SRP_G_3072, x, SRP_N_3072);
  const b = fixed?.b ?? bytesToBigInt(crypto.randomBytes(32)) % SRP_N_3072;
  const k = bytesToBigInt(
    nodeSha512(bigIntToBytes(SRP_N_3072, SRP_BYTE_LEN), bigIntToBytes(SRP_G_3072, SRP_BYTE_LEN)),
  );
  const B = (k * v + modPow(SRP_G_3072, b, SRP_N_3072)) % SRP_N_3072;
  const BBuf = bigIntToBytes(B, SRP_BYTE_LEN);
  const nonce = fixed?.nonce ?? crypto.randomBytes(12);
  return { username, salt, v, b, BBuf, verifierBuf: bigIntToBytes(v, SRP_BYTE_LEN), nonce };
}

function serverStep2(
  srv: ReturnType<typeof makeServerSrp>,
  ABuf: Uint8Array,
  M1: Uint8Array,
): { sessionKey: Buffer; M2: Buffer } | null {
  const A = bytesToBigInt(ABuf);
  if (A % SRP_N_3072 === 0n) return null;
  const u = bytesToBigInt(nodeSha512(bigIntToBytes(A, SRP_BYTE_LEN), srv.BBuf));
  if (u === 0n) return null;
  const S = modPow((A * modPow(srv.v, u, SRP_N_3072)) % SRP_N_3072, srv.b, SRP_N_3072);
  const K = nodeSha512(bigIntToBytes(S, 0));
  const hn = nodeSha512(bigIntToBytes(SRP_N_3072, SRP_BYTE_LEN));
  const hg = nodeSha512(bigIntToBytes(SRP_G_3072, SRP_BYTE_LEN));
  const hng = Buffer.alloc(64);
  for (let i = 0; i < 64; i += 1) hng[i] = must(hn[i]) ^ must(hg[i]);
  const expectedM1 = nodeSha512(
    hng,
    nodeSha512(srv.username),
    srv.salt,
    bigIntToBytes(A, SRP_BYTE_LEN),
    srv.BBuf,
    K,
  );
  if (!crypto.timingSafeEqual(expectedM1, M1)) return null;
  const M2 = nodeSha512(bigIntToBytes(A, SRP_BYTE_LEN), M1, K);
  return { sessionKey: K.subarray(0, 32), M2 };
}

test('protobuf SessionData / Sec2Payload encode and decode round-trips', () => {
  const user = new TextEncoder().encode('local-admin');
  const pubA = crypto.randomBytes(384);
  const cmd0Bytes = encodeSec2Cmd0(user, pubA);
  const dec0 = decodeSec2SessionMessage(cmd0Bytes);
  assert.equal(dec0.kind, 'cmd0');
  assert.equal(Buffer.from(dec0.username).toString('utf8'), 'local-admin');
  assert.deepEqual(Buffer.from(dec0.clientPubkey), pubA);

  const pubB = crypto.randomBytes(384);
  const salt = crypto.randomBytes(16);
  const resp0Bytes = encodeSec2Resp0(0, pubB, salt);
  const decR0 = decodeSec2SessionMessage(resp0Bytes);
  assert.equal(decR0.kind, 'resp0');
  assert.equal(decR0.status, 0);
  assert.deepEqual(Buffer.from(decR0.devicePubkey), pubB);
  assert.deepEqual(Buffer.from(decR0.deviceSalt), salt);

  const proofM1 = crypto.randomBytes(64);
  const cmd1Bytes = encodeSec2Cmd1(proofM1);
  const dec1 = decodeSec2SessionMessage(cmd1Bytes);
  assert.equal(dec1.kind, 'cmd1');
  assert.deepEqual(Buffer.from(dec1.clientProof), proofM1);

  const proofM2 = crypto.randomBytes(64);
  const nonce = crypto.randomBytes(12);
  const resp1Bytes = encodeSec2Resp1(0, proofM2, nonce);
  const decR1 = decodeSec2SessionMessage(resp1Bytes);
  assert.equal(decR1.kind, 'resp1');
  assert.equal(decR1.status, 0);
  assert.deepEqual(Buffer.from(decR1.deviceProof), proofM2);
  assert.deepEqual(Buffer.from(decR1.deviceNonce), nonce);
});

test('ESP_NG_3072 SRP6a handshake derives matching session key and M1/M2', async () => {
  const srv = makeServerSrp('grant_user', 's3cr3t-pass-99');
  const computedVerifier = computeSrpVerifier('grant_user', 's3cr3t-pass-99', srv.salt);
  assert.deepEqual(Buffer.from(computedVerifier), Buffer.from(srv.verifierBuf));

  const hs = createSec2ClientHandshake('grant_user', 's3cr3t-pass-99');
  const cmd0 = decodeSec2SessionMessage(hs.buildCmd0());
  assert.equal(cmd0.kind, 'cmd0');

  const resp0Bytes = encodeSec2Resp0(0, srv.BBuf, srv.salt);
  const cmd1Bytes = await hs.processResp0(resp0Bytes);
  const cmd1 = decodeSec2SessionMessage(cmd1Bytes);
  assert.equal(cmd1.kind, 'cmd1');

  const srvStep2 = serverStep2(srv, cmd0.clientPubkey, cmd1.clientProof);
  assert.ok(srvStep2 !== null, 'server should accept client M1');

  const resp1Bytes = encodeSec2Resp1(0, srvStep2.M2, srv.nonce);
  const clientCipher = hs.processResp1(resp1Bytes);

  // Verify client cipher matches Node AES-256-GCM using server sessionKey and patch_ver=1 nonce
  const iv0 = Buffer.from(srv.nonce);
  const cipher = crypto.createCipheriv('aes-256-gcm', srvStep2.sessionKey, iv0);
  const pt = Buffer.from('{"op":"info"}', 'utf8');
  const expectedCt = Buffer.concat([cipher.update(pt), cipher.final(), cipher.getAuthTag()]);

  const clientCt = await clientCipher.encrypt(pt);
  assert.deepEqual(Buffer.from(clientCt), expectedCt);
});

test('ESP_NG_3072 SRP6a uses unpadded minimal S bytes when S < 2^3064 (leading zero byte)', async () => {
  const salt = Buffer.alloc(16, 0x42);
  const clientPrivateA = 0x123456789abcdef0123456789abcdef0n;
  const serverPrivateB = 531n;
  const nonce = Buffer.from([
    0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x00, 0x00, 0x00, 0x01,
  ]);
  const srv = makeServerSrp('vec_user', 'vec_password', { salt, b: serverPrivateB, nonce });

  const hs = createSec2ClientHandshake('vec_user', 'vec_password', { clientPrivateA });
  const cmd0 = decodeSec2SessionMessage(hs.buildCmd0());
  assert.equal(cmd0.kind, 'cmd0');

  const u = bytesToBigInt(
    nodeSha512(bigIntToBytes(bytesToBigInt(cmd0.clientPubkey), SRP_BYTE_LEN), srv.BBuf),
  );
  const S = modPow(
    (bytesToBigInt(cmd0.clientPubkey) * modPow(srv.v, u, SRP_N_3072)) % SRP_N_3072,
    srv.b,
    SRP_N_3072,
  );
  assert.ok(S < 1n << 3064n, 'deterministic vector must have S < 2^3064');
  assert.equal(bigIntToBytes(S, 0).byteLength, 383);

  const cmd1Bytes = await hs.processResp0(encodeSec2Resp0(0, srv.BBuf, srv.salt));
  const cmd1 = decodeSec2SessionMessage(cmd1Bytes);
  assert.equal(cmd1.kind, 'cmd1');

  const srvStep2 = serverStep2(srv, cmd0.clientPubkey, cmd1.clientProof);
  assert.ok(srvStep2 !== null, 'server must accept M1 derived from unpadded S');

  const clientCipher = hs.processResp1(encodeSec2Resp1(0, srvStep2.M2, srv.nonce));
  const pt = Buffer.from('{"op":"info"}', 'utf8');
  const cipher = crypto.createCipheriv('aes-256-gcm', srvStep2.sessionKey, nonce);
  const expectedCt = Buffer.concat([cipher.update(pt), cipher.final(), cipher.getAuthTag()]);
  assert.deepEqual(Buffer.from(await clientCipher.encrypt(pt)), expectedCt);
});

test('Sec2 nonce counter rejects 0 and wrap-around to 0', () => {
  const zeroNonce = Buffer.from([
    0x10, 0x20, 0x30, 0x40, 0x50, 0x60, 0x70, 0x80, 0x00, 0x00, 0x00, 0x00,
  ]);
  assert.throws(() => takeAndIncrementSec2Nonce(new Uint8Array(zeroNonce)), /must not be 0/);
  assert.throws(() => new Sec2Cipher(crypto.randomBytes(32), zeroNonce), /must not be 0/);

  const maxNonce = new Uint8Array([
    0x10, 0x20, 0x30, 0x40, 0x50, 0x60, 0x70, 0x80, 0xff, 0xff, 0xff, 0xff,
  ]);
  const used = takeAndIncrementSec2Nonce(maxNonce);
  assert.deepEqual(Buffer.from(used.subarray(8, 12)), Buffer.from([0xff, 0xff, 0xff, 0xff]));
  assert.throws(() => takeAndIncrementSec2Nonce(maxNonce), /must not be 0/);
});

test('BleSec2FrameReassembler exposes isEmpty getter', () => {
  const r = new BleSec2FrameReassembler();
  assert.equal(r.isEmpty, true);
  r.push(new Uint8Array([BLE_CHAN_SEC2_CMD, 0x00, 0x04]));
  assert.equal(r.isEmpty, false);
  const frames = r.push(new Uint8Array([1, 2, 3, 4]));
  assert.equal(frames.length, 1);
  assert.equal(r.isEmpty, true);
});

test('ESP_NG_3072 SRP6a rejects wrong password and bad M2', async () => {
  const srv = makeServerSrp('grant_user', 'right-password');
  const hs = createSec2ClientHandshake('grant_user', 'wrong-password');
  const cmd0 = decodeSec2SessionMessage(hs.buildCmd0());
  assert.equal(cmd0.kind, 'cmd0');

  const cmd1Bytes = await hs.processResp0(encodeSec2Resp0(0, srv.BBuf, srv.salt));
  const cmd1 = decodeSec2SessionMessage(cmd1Bytes);
  assert.equal(cmd1.kind, 'cmd1');

  const srvStep2 = serverStep2(srv, cmd0.clientPubkey, cmd1.clientProof);
  assert.equal(srvStep2, null);

  assert.throws(
    () => hs.processResp1(encodeSec2Resp1(0, crypto.randomBytes(64), srv.nonce)),
    /sec2_auth_failed/,
  );
});

test('AES-256-GCM patch_ver = 1 12-byte nonce counter encrypt/decrypt round-trip', async () => {
  const key = crypto.randomBytes(32);
  const initialNonce = Buffer.from([
    0x10, 0x20, 0x30, 0x40, 0x50, 0x60, 0x70, 0x80, 0x00, 0x00, 0x00, 0xfe,
  ]);

  const ivTracker = new Uint8Array(initialNonce);
  const n0 = takeAndIncrementSec2Nonce(ivTracker);
  const n1 = takeAndIncrementSec2Nonce(ivTracker);
  const n2 = takeAndIncrementSec2Nonce(ivTracker);
  assert.deepEqual(Buffer.from(n0.subarray(8, 12)), Buffer.from([0x00, 0x00, 0x00, 0xfe]));
  assert.deepEqual(Buffer.from(n1.subarray(8, 12)), Buffer.from([0x00, 0x00, 0x00, 0xff]));
  assert.deepEqual(Buffer.from(n2.subarray(8, 12)), Buffer.from([0x00, 0x00, 0x01, 0x00]));

  const sender = new Sec2Cipher(key, initialNonce);
  const receiver = new Sec2Cipher(key, initialNonce);

  for (const text of [
    '{"op":"info"}',
    '{"op":"configure","wifiSsid":"GateNet"}',
    '{"op":"identify","seconds":5}',
  ]) {
    const ct = await sender.encrypt(new TextEncoder().encode(text));
    const pt = await receiver.decrypt(ct);
    assert.equal(new TextDecoder().decode(pt), text);
  }

  // Tampered ciphertext fails authentication
  const ctBad = await sender.encrypt(new TextEncoder().encode('tamper-test'));
  ctBad[0] = must(ctBad[0]) ^ 0xff;
  await assert.rejects(() => receiver.decrypt(ctBad));

  sender.close();
  await assert.rejects(() => sender.encrypt(new TextEncoder().encode('after-close')), /closed/);
});

test('BLE Security 2 framing and post-link Web Bluetooth session handshake + configure', async () => {
  const srv = makeServerSrp('breakglass', 'ble-pass-123');
  let srvState: {
    step: number;
    sessionKey?: Buffer;
    iv?: Buffer;
  } = { step: 0 };

  const infoPayload = JSON.stringify({
    ok: true,
    deviceId: '0123456789abcdef',
    boardVariant: 'p4-wifi6',
    chipRev: '3.0',
    keySource: 'ecdsa_efuse',
    firmware: '1.10.0',
    linked: true,
    sec2Required: true,
    features: ['wifi', 'ble', 'identify_led'],
    network: { link: 'wifi', ip: '192.168.1.44' },
    server: { host: 'gate.example.com', state: 'connected' },
  });

  const listeners = new Map<string, Set<(ev: Event) => void>>();
  const rxReassembler = new BleSec2FrameReassembler();

  const controlChar: BluetoothRemoteGATTCharacteristic = {
    uuid: BRIDGE_BLE_CONTROL_CHAR_UUID,
    value: undefined,
    readValue: () => Promise.resolve(new DataView(new ArrayBuffer(0))),
    startNotifications: () => Promise.resolve(controlChar),
    stopNotifications: () => Promise.resolve(controlChar),
    addEventListener: (type: string, cb: EventListenerOrEventListenerObject) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(cb as (ev: Event) => void);
    },
    removeEventListener: (type: string, cb: EventListenerOrEventListenerObject) => {
      listeners.get(type)?.delete(cb as (ev: Event) => void);
    },
    dispatchEvent: () => true,
    writeValue: (val: BufferSource) => {
      const bytes =
        val instanceof ArrayBuffer
          ? new Uint8Array(val)
          : new Uint8Array(val.buffer, val.byteOffset, val.byteLength);
      const frames = rxReassembler.push(bytes);
      for (const frame of frames) {
        let replyBytes: Uint8Array;
        if (frame.channel === BLE_CHAN_SEC2_SESSION) {
          const msg = decodeSec2SessionMessage(frame.payload);
          if (msg.kind === 'cmd0') {
            srvState = { step: 1 };
            replyBytes = encodeBleSec2Frame(
              BLE_CHAN_SEC2_SESSION,
              encodeSec2Resp0(0, srv.BBuf, srv.salt),
            );
            // Store client A on srvState for cmd1
            (srvState as { clientA?: Uint8Array }).clientA = msg.clientPubkey;
          } else if (msg.kind === 'cmd1') {
            const clientA = must((srvState as { clientA?: Uint8Array }).clientA);
            const res = must(serverStep2(srv, clientA, msg.clientProof));
            srvState.sessionKey = res.sessionKey;
            srvState.iv = Buffer.from(srv.nonce);
            replyBytes = encodeBleSec2Frame(
              BLE_CHAN_SEC2_SESSION,
              encodeSec2Resp1(0, res.M2, srv.nonce),
            );
          } else {
            throw new Error('Unexpected session message');
          }
        } else {
          const ivEnc = takeAndIncrementSec2Nonce(must(srvState.iv));
          const decipher = crypto.createDecipheriv('aes-256-gcm', must(srvState.sessionKey), ivEnc);
          const ct = frame.payload.subarray(0, frame.payload.byteLength - 16);
          const tag = frame.payload.subarray(frame.payload.byteLength - 16);
          decipher.setAuthTag(tag);
          const pt = Buffer.concat([decipher.update(ct), decipher.final()]);
          const req = JSON.parse(pt.toString('utf8')) as { op: string };
          const respJson =
            req.op === 'configure'
              ? JSON.stringify({ ok: true, restart: true })
              : JSON.stringify({ ok: true });
          const ivReply = takeAndIncrementSec2Nonce(must(srvState.iv));
          const cipher = crypto.createCipheriv('aes-256-gcm', must(srvState.sessionKey), ivReply);
          const replyCt = Buffer.concat([
            cipher.update(Buffer.from(respJson, 'utf8')),
            cipher.final(),
            cipher.getAuthTag(),
          ]);
          replyBytes = encodeBleSec2Frame(BLE_CHAN_SEC2_CMD, replyCt);
        }

        queueMicrotask(() => {
          for (const chunk of chunkBleBytes(replyBytes, 20)) {
            const view = new DataView(
              chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength),
            );
            (controlChar as { value?: DataView }).value = view;
            for (const cb of listeners.get('characteristicvaluechanged') ?? []) {
              cb({ target: controlChar } as unknown as Event);
            }
          }
        });
      }
      return Promise.resolve();
    },
  };

  const infoChar: BluetoothRemoteGATTCharacteristic = {
    uuid: BRIDGE_BLE_INFO_CHAR_UUID,
    readValue: () => {
      const bytes = new TextEncoder().encode(infoPayload);
      return Promise.resolve(
        new DataView(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)),
      );
    },
    writeValue: () => Promise.resolve(),
    startNotifications: () => Promise.resolve(infoChar),
    stopNotifications: () => Promise.resolve(infoChar),
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };

  const gattServer: BluetoothRemoteGATTServer = {
    device: null as unknown as BluetoothDevice,
    connected: true,
    connect: () => Promise.resolve(gattServer),
    disconnect: () => {},
    getPrimaryService: (uuid: string) => {
      assert.equal(uuid, BRIDGE_BLE_SERVICE_UUID);
      return Promise.resolve({
        uuid,
        getCharacteristic: (charUuid: string) => {
          if (charUuid === BRIDGE_BLE_INFO_CHAR_UUID) return Promise.resolve(infoChar);
          if (charUuid === BRIDGE_BLE_CONTROL_CHAR_UUID) return Promise.resolve(controlChar);
          return Promise.reject(new Error(`Unknown char ${charUuid}`));
        },
      });
    },
  };

  const mockDevice: BluetoothDevice = {
    id: 'mock-ble-id',
    name: 'DKS-Bridge-0123',
    gatt: gattServer,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
  (gattServer as { device: BluetoothDevice }).device = mockDevice;

  const session = await connectBridgeBluetooth(mockDevice);
  assert.equal(session.sec2Required, true);
  assert.equal(session.sec2Authenticated, false);
  await assert.rejects(
    () => session.identify(),
    (err: unknown) => (err as { code?: string })?.code === 'auth_required',
  );

  await session.authenticateSec2('breakglass', 'ble-pass-123');
  assert.equal(session.sec2Authenticated, true);

  const idRes = await session.identify(3);
  assert.deepEqual(idRes, { ok: true });

  const cfgRes = await session.configure({ wifiSsid: 'GateWiFi', wifiPass: 'supersecret8' });
  assert.deepEqual(cfgRes, { ok: true, configured: false, restart: true });

  // Concurrent Sec2 commands serialize cleanly behind the session mutex instead of throwing busy or desyncing nonces.
  const [r1, r2] = await Promise.all([session.identify(1), session.identify(2)]);
  assert.deepEqual(r1, { ok: true });
  assert.deepEqual(r2, { ok: true });

  await session.close();
});

test('BLE configure refuses unauthenticated plain transport when linked=true even if sec2Required=false', async () => {
  const infoPayload = JSON.stringify({
    ok: true,
    deviceId: '0123456789abcdef',
    boardVariant: 'p4-wifi6',
    chipRev: '3.0',
    keySource: 'ecdsa_efuse',
    firmware: '1.10.0',
    linked: true,
    sec2Required: false,
    features: ['wifi', 'ble'],
    network: { link: 'wifi', ip: '192.168.1.44' },
    server: { host: 'gate.example.com', state: 'connected' },
  });
  const controlChar: BluetoothRemoteGATTCharacteristic = {
    uuid: BRIDGE_BLE_CONTROL_CHAR_UUID,
    value: undefined,
    readValue: () => Promise.resolve(new DataView(new ArrayBuffer(0))),
    writeValue: () => Promise.reject(new Error('must not write unauthenticated')),
    startNotifications: () => Promise.resolve(controlChar),
    stopNotifications: () => Promise.resolve(controlChar),
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
  const infoChar: BluetoothRemoteGATTCharacteristic = {
    uuid: BRIDGE_BLE_INFO_CHAR_UUID,
    readValue: () => {
      const bytes = new TextEncoder().encode(infoPayload);
      return Promise.resolve(
        new DataView(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)),
      );
    },
    writeValue: () => Promise.resolve(),
    startNotifications: () => Promise.resolve(infoChar),
    stopNotifications: () => Promise.resolve(infoChar),
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
  const gattServer: BluetoothRemoteGATTServer = {
    device: null as unknown as BluetoothDevice,
    connected: true,
    connect: () => Promise.resolve(gattServer),
    disconnect: () => {},
    getPrimaryService: () =>
      Promise.resolve({
        uuid: BRIDGE_BLE_SERVICE_UUID,
        getCharacteristic: (charUuid: string) => {
          if (charUuid === BRIDGE_BLE_INFO_CHAR_UUID) return Promise.resolve(infoChar);
          if (charUuid === BRIDGE_BLE_CONTROL_CHAR_UUID) return Promise.resolve(controlChar);
          return Promise.reject(new Error(`Unknown char ${charUuid}`));
        },
      }),
  };
  const mockDevice: BluetoothDevice = {
    id: 'mock-ble-downgrade',
    name: 'DKS-Bridge-0123',
    gatt: gattServer,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
  (gattServer as { device: BluetoothDevice }).device = mockDevice;

  const session = await connectBridgeBluetooth(mockDevice);
  assert.equal(session.sec2Required, true);
  assert.equal(session.info.sec2Required, true);
  await assert.rejects(
    () => session.configure({ serverHost: 'evil.example.com' }),
    (err: unknown) => (err as { code?: string })?.code === 'auth_required',
  );
  await session.close();
});

test('SRP handshake dispose() is idempotent and clears interrupted handshake state', async () => {
  const srv = makeServerSrp('grant_user', 's3cr3t-pass-99');
  const hs = createSec2ClientHandshake('grant_user', 's3cr3t-pass-99');
  const cmd0 = hs.buildCmd0();
  assert.ok(cmd0.byteLength > 0);

  await hs.processResp0(encodeSec2Resp0(0, srv.BBuf, srv.salt));
  hs.dispose();
  hs.dispose();

  assert.throws(() => hs.buildCmd0(), /sec2_handshake_disposed/);
  await assert.rejects(
    () => hs.processResp0(encodeSec2Resp0(0, srv.BBuf, srv.salt)),
    /sec2_handshake_disposed/,
  );
  assert.throws(
    () => hs.processResp1(encodeSec2Resp1(0, crypto.randomBytes(64), srv.nonce)),
    /sec2_handshake_out_of_order/,
  );
});

test('BLE authenticateSec2 leaves session unauthenticated when handshake is interrupted', async () => {
  const infoPayload = JSON.stringify({
    ok: true,
    deviceId: '0123456789abcdef',
    boardVariant: 'p4-wifi6',
    chipRev: '3.0',
    keySource: 'ecdsa_efuse',
    firmware: '1.10.0',
    linked: true,
    sec2Required: true,
    features: ['wifi', 'ble'],
    network: { link: 'wifi', ip: '192.168.1.44' },
    server: { host: 'gate.example.com', state: 'connected' },
  });
  const listeners = new Map<string, Set<(ev: Event) => void>>();
  const controlChar: BluetoothRemoteGATTCharacteristic = {
    uuid: BRIDGE_BLE_CONTROL_CHAR_UUID,
    value: undefined,
    readValue: () => Promise.resolve(new DataView(new ArrayBuffer(0))),
    startNotifications: () => Promise.resolve(controlChar),
    stopNotifications: () => Promise.resolve(controlChar),
    addEventListener: (type: string, cb: EventListenerOrEventListenerObject) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(cb as (ev: Event) => void);
    },
    removeEventListener: (type: string, cb: EventListenerOrEventListenerObject) => {
      listeners.get(type)?.delete(cb as (ev: Event) => void);
    },
    dispatchEvent: () => true,
    writeValue: () => Promise.reject(new Error('ble_link_dropped')),
  };
  const infoChar: BluetoothRemoteGATTCharacteristic = {
    uuid: BRIDGE_BLE_INFO_CHAR_UUID,
    readValue: () => {
      const bytes = new TextEncoder().encode(infoPayload);
      return Promise.resolve(
        new DataView(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)),
      );
    },
    writeValue: () => Promise.resolve(),
    startNotifications: () => Promise.resolve(infoChar),
    stopNotifications: () => Promise.resolve(infoChar),
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
  const gattServer: BluetoothRemoteGATTServer = {
    device: null as unknown as BluetoothDevice,
    connected: true,
    connect: () => Promise.resolve(gattServer),
    disconnect: () => {},
    getPrimaryService: () =>
      Promise.resolve({
        uuid: BRIDGE_BLE_SERVICE_UUID,
        getCharacteristic: (charUuid: string) => {
          if (charUuid === BRIDGE_BLE_INFO_CHAR_UUID) return Promise.resolve(infoChar);
          if (charUuid === BRIDGE_BLE_CONTROL_CHAR_UUID) return Promise.resolve(controlChar);
          return Promise.reject(new Error(`Unknown char ${charUuid}`));
        },
      }),
  };
  const mockDevice: BluetoothDevice = {
    id: 'mock-ble-interrupted',
    name: 'DKS-Bridge-0123',
    gatt: gattServer,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
  (gattServer as { device: BluetoothDevice }).device = mockDevice;

  const session = await connectBridgeBluetooth(mockDevice);
  await assert.rejects(() => session.authenticateSec2('breakglass', 'pw'), /ble_link_dropped/);
  assert.equal(session.sec2Authenticated, false);
  await assert.rejects(
    () => session.configure({ serverHost: 'gate.example.com' }),
    (err: unknown) => (err as { code?: string })?.code === 'auth_required',
  );
  await session.close();
});
