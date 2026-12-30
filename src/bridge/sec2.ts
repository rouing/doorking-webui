/**
 * @module web/ui/bridge/sec2
 *
 * Dependency-free TypeScript Protocomm Security 2 client (`ESP_NG_3072`, `g = 5`, `SHA-512`,
 * `AES-256-GCM` with `patch_ver = 1` 12-byte nonce counter, minimal `SessionData`/`Sec2Payload` protobuf).
 * Matches `DKS-RS232-USB-BRIDGE/components/dks_core/src/sec2_session.c` and ESP-IDF `protocomm_security2`.
 */

const SRP_N_3072_HEX =
  'FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74' +
  '020BBEA63B139B22514A08798E3404DDEF9519B3CD3A431B302B0A6DF25F1437' +
  '4FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7ED' +
  'EE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3DC2007CB8A163BF05' +
  '98DA48361C55D39A69163FA8FD24CF5F83655D23DCA3AD961C62F356208552BB' +
  '9ED529077096966D670C354E4ABC9804F1746C08CA18217C32905E462E36CE3B' +
  'E39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9DE2BCBF695581718' +
  '3995497CEA956AE515D2261898FA051015728E5A8AAAC42DAD33170D04507A33' +
  'A85521ABDF1CBA64ECFB850458DBEF0A8AEA71575D060C7DB3970F85A6E1E4C7' +
  'ABF5AE8CDB0933D71E8C94E04A25619DCEE3D2261AD2EE6BF12FFA06D98A0864' +
  'D87602733EC86A64521F2B18177B200CBBE117577A615D6C770988C0BAD946E2' +
  '08E24FA074E5AB3143DB5BFCE0FD108E4B82D120A93AD2CAFFFFFFFFFFFFFFFF';

export const SRP_N_3072 = BigInt(`0x${SRP_N_3072_HEX}`);
export const SRP_G_3072 = 5n;
export const SRP_BYTE_LEN = 384;
export const SEC2_NONCE_BYTES = 12;
export const SEC2_KEY_BYTES = 32;

const te = new TextEncoder();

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

export function bigIntToBytes(value: bigint, length = SRP_BYTE_LEN): Uint8Array {
  if (value < 0n) throw new RangeError('bigIntToBytes requires non-negative bigint');
  let hex = value.toString(16);
  if (hex.length % 2 !== 0) hex = `0${hex}`;
  const raw = new Uint8Array(hex.length / 2);
  for (let i = 0; i < raw.length; i += 1) {
    raw[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  if (length === 0) return raw;
  if (raw.length > length) {
    return raw.subarray(raw.length - length);
  }
  if (raw.length === length) return raw;
  const out = new Uint8Array(length);
  out.set(raw, length - raw.length);
  return out;
}

export function bytesToBigInt(bytes: Uint8Array): bigint {
  if (bytes.byteLength === 0) return 0n;
  let hex = '';
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return BigInt(`0x${hex}`);
}

export function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  if (mod <= 0n) throw new RangeError('mod must be positive');
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    e >>= 1n;
    b = (b * b) % mod;
  }
  return result;
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto SubtleCrypto is unavailable in this environment.');
  }
  return subtle;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function sha512(...parts: (Uint8Array | string)[]): Promise<Uint8Array> {
  const raw = concatBytes(...parts.map((p) => (typeof p === 'string' ? te.encode(p) : p)));
  const digest = await getSubtle().digest('SHA-512', toArrayBuffer(raw));
  return new Uint8Array(digest);
}

const N_BYTES = bigIntToBytes(SRP_N_3072, SRP_BYTE_LEN);
const G_BYTES = bigIntToBytes(SRP_G_3072, SRP_BYTE_LEN);

// --- Minimal Protobuf for SessionData / Sec2Payload ---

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

function decodeProtoFields(buf: Uint8Array): Map<number, number | Uint8Array> {
  const fields = new Map<number, number | Uint8Array>();
  let pos = 0;

  const readVarint = (): number => {
    let val = 0;
    let shift = 0;
    while (pos < buf.byteLength) {
      const b = buf[pos++];
      if (b === undefined) break;
      val += (b & 0x7f) * 2 ** shift;
      if ((b & 0x80) === 0) return val;
      shift += 7;
      if (shift > 53) throw new Error('Protobuf varint overflow');
    }
    throw new Error('Truncated protobuf varint');
  };

  while (pos < buf.byteLength) {
    const tag = readVarint();
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x07;
    if (fieldNum === 0) throw new Error('Invalid protobuf field 0');
    if (wireType === 0) {
      fields.set(fieldNum, readVarint());
    } else if (wireType === 1) {
      if (pos + 8 > buf.byteLength) throw new Error('Truncated fixed64 field');
      pos += 8;
    } else if (wireType === 2) {
      const len = readVarint();
      if (pos + len > buf.byteLength) throw new Error('Truncated length-delimited field');
      fields.set(fieldNum, buf.subarray(pos, pos + len));
      pos += len;
    } else if (wireType === 5) {
      if (pos + 4 > buf.byteLength) throw new Error('Truncated fixed32 field');
      pos += 4;
    } else {
      throw new Error(`Unsupported protobuf wire type ${wireType}`);
    }
  }
  return fields;
}

export type Sec2DecodedMessage =
  | { kind: 'cmd0'; username: Uint8Array; clientPubkey: Uint8Array }
  | { kind: 'resp0'; status: number; devicePubkey: Uint8Array; deviceSalt: Uint8Array }
  | { kind: 'cmd1'; clientProof: Uint8Array }
  | { kind: 'resp1'; status: number; deviceProof: Uint8Array; deviceNonce: Uint8Array };

export function encodeSec2Cmd0(username: Uint8Array, clientPubkey: Uint8Array): Uint8Array {
  const sc0 = concatBytes(encodeBytesField(1, username), encodeBytesField(2, clientPubkey));
  const sec2 = encodeBytesField(20, sc0);
  return concatBytes(encodeEnumField(2, 2), encodeBytesField(12, sec2));
}

export function encodeSec2Cmd1(clientProof: Uint8Array): Uint8Array {
  const sc1 = encodeBytesField(1, clientProof);
  const sec2 = concatBytes(encodeEnumField(1, 2), encodeBytesField(22, sc1));
  return concatBytes(encodeEnumField(2, 2), encodeBytesField(12, sec2));
}

function getBytesField(fields: Map<number, number | Uint8Array>, key: number): Uint8Array {
  const v = fields.get(key);
  return v instanceof Uint8Array ? v : new Uint8Array(0);
}

function getIntField(fields: Map<number, number | Uint8Array>, key: number): number {
  const v = fields.get(key);
  return typeof v === 'number' ? v : 0;
}

export function decodeSec2SessionMessage(buf: Uint8Array): Sec2DecodedMessage {
  const session = decodeProtoFields(buf);
  const secVer = getIntField(session, 2);
  if (secVer !== 2) {
    throw new Error(`Unexpected SessionData sec_ver: ${secVer}`);
  }
  const sec2Bytes = session.get(12);
  if (!(sec2Bytes instanceof Uint8Array)) {
    throw new Error('Missing Sec2Payload in SessionData');
  }
  const sec2 = decodeProtoFields(sec2Bytes);
  const msgType = getIntField(sec2, 1);

  if (msgType === 0 && sec2.get(20) instanceof Uint8Array) {
    const sc0 = decodeProtoFields(sec2.get(20) as Uint8Array);
    return {
      kind: 'cmd0',
      username: getBytesField(sc0, 1),
      clientPubkey: getBytesField(sc0, 2),
    };
  }
  if (msgType === 1 && sec2.get(21) instanceof Uint8Array) {
    const sr0 = decodeProtoFields(sec2.get(21) as Uint8Array);
    return {
      kind: 'resp0',
      status: getIntField(sr0, 1),
      devicePubkey: getBytesField(sr0, 2),
      deviceSalt: getBytesField(sr0, 3),
    };
  }
  if (msgType === 2 && sec2.get(22) instanceof Uint8Array) {
    const sc1 = decodeProtoFields(sec2.get(22) as Uint8Array);
    return {
      kind: 'cmd1',
      clientProof: getBytesField(sc1, 1),
    };
  }
  if (msgType === 3 && sec2.get(23) instanceof Uint8Array) {
    const sr1 = decodeProtoFields(sec2.get(23) as Uint8Array);
    return {
      kind: 'resp1',
      status: getIntField(sr1, 1),
      deviceProof: getBytesField(sr1, 2),
      deviceNonce: getBytesField(sr1, 3),
    };
  }
  throw new Error(`Unsupported or malformed Sec2Payload msg=${msgType}`);
}

// --- AES-256-GCM with patch_ver = 1 12-byte nonce counter ---

/**
 * Reads the current 12-byte IV and advances the big-endian 32-bit counter in bytes `8..11` by 1.
 * Matches ESP-IDF `protocomm_security2` `patch_ver = 1`.
 */
export function takeAndIncrementSec2Nonce(iv: Uint8Array): Uint8Array {
  if (iv.byteLength !== SEC2_NONCE_BYTES) {
    throw new RangeError(`Sec2 nonce must be ${SEC2_NONCE_BYTES} bytes`);
  }
  const counter =
    (((iv[8] ?? 0) << 24) | ((iv[9] ?? 0) << 16) | ((iv[10] ?? 0) << 8) | (iv[11] ?? 0)) >>> 0;
  if (counter === 0) {
    throw new Error('Sec2 nonce counter must not be 0');
  }
  const current = new Uint8Array(iv);
  const next = (counter + 1) >>> 0;
  iv[8] = (next >>> 24) & 0xff;
  iv[9] = (next >>> 16) & 0xff;
  iv[10] = (next >>> 8) & 0xff;
  iv[11] = next & 0xff;
  return current;
}

export class Sec2Cipher {
  private readonly keyBytes: Uint8Array;
  private readonly iv: Uint8Array;
  private cryptoKeyPromise: Promise<CryptoKey> | null = null;
  private closed = false;

  constructor(sessionKey: Uint8Array, initialNonce: Uint8Array) {
    if (sessionKey.byteLength !== SEC2_KEY_BYTES) {
      throw new RangeError(`Sec2 session key must be ${SEC2_KEY_BYTES} bytes`);
    }
    if (initialNonce.byteLength !== SEC2_NONCE_BYTES) {
      throw new RangeError(`Sec2 initial nonce must be ${SEC2_NONCE_BYTES} bytes`);
    }
    const counter =
      (((initialNonce[8] ?? 0) << 24) |
        ((initialNonce[9] ?? 0) << 16) |
        ((initialNonce[10] ?? 0) << 8) |
        (initialNonce[11] ?? 0)) >>>
      0;
    if (counter === 0) {
      throw new RangeError('Sec2 initial nonce counter must not be 0');
    }
    this.keyBytes = new Uint8Array(sessionKey);
    this.iv = new Uint8Array(initialNonce);
  }

  private getKey(): Promise<CryptoKey> {
    if (this.closed) return Promise.reject(new Error('Security 2 session is closed.'));
    if (!this.cryptoKeyPromise) {
      this.cryptoKeyPromise = getSubtle().importKey(
        'raw',
        toArrayBuffer(this.keyBytes),
        { name: 'AES-GCM' },
        false,
        ['encrypt', 'decrypt'],
      );
    }
    return this.cryptoKeyPromise;
  }

  async encrypt(plaintext: Uint8Array): Promise<Uint8Array> {
    if (this.closed) throw new Error('Security 2 session is closed.');
    const key = await this.getKey();
    if (this.closed) throw new Error('Security 2 session is closed.');
    const nonce = takeAndIncrementSec2Nonce(this.iv);
    const ct = await getSubtle().encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(nonce), tagLength: 128 },
      key,
      toArrayBuffer(plaintext),
    );
    return new Uint8Array(ct);
  }

  async decrypt(ciphertextWithTag: Uint8Array): Promise<Uint8Array> {
    if (this.closed) throw new Error('Security 2 session is closed.');
    if (ciphertextWithTag.byteLength < 17) {
      throw new Error('sec2_invalid_payload');
    }
    const key = await this.getKey();
    if (this.closed) throw new Error('Security 2 session is closed.');
    const nonce = takeAndIncrementSec2Nonce(this.iv);
    const pt = await getSubtle().decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(nonce), tagLength: 128 },
      key,
      toArrayBuffer(ciphertextWithTag),
    );
    return new Uint8Array(pt);
  }

  close(): void {
    this.closed = true;
    this.keyBytes.fill(0);
    this.iv.fill(0);
    this.cryptoKeyPromise = null;
  }
}

// --- SRP6a Client Handshake (ESP_NG_3072, g = 5, SHA-512) ---

export interface Sec2HandshakeState {
  buildCmd0(): Uint8Array;
  processResp0(resp0Bytes: Uint8Array): Promise<Uint8Array>;
  processResp1(resp1Bytes: Uint8Array): Sec2Cipher;
  dispose(): void;
}

export interface Sec2VectorOptions {
  clientPrivateA?: bigint;
}

export function createSec2ClientHandshake(
  username: string,
  password: string,
  opts: Sec2VectorOptions = {},
): Sec2HandshakeState {
  const userBytes = te.encode(username);
  let a: bigint;
  if (opts.clientPrivateA !== undefined) {
    a = opts.clientPrivateA % SRP_N_3072;
  } else {
    const randA = new Uint8Array(32);
    globalThis.crypto.getRandomValues(randA);
    a = bytesToBigInt(randA) % SRP_N_3072;
    randA.fill(0);
  }
  if (a === 0n) a = 1n;

  const A = modPow(SRP_G_3072, a, SRP_N_3072);
  const ABytes = bigIntToBytes(A, SRP_BYTE_LEN);

  let disposed = false;
  let sessionKey: Uint8Array | null = null;
  let expectedM2: Uint8Array | null = null;
  let activeK: Uint8Array | null = null;
  let activeInner: Uint8Array | null = null;

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    a = 0n;
    userBytes.fill(0);
    ABytes.fill(0);
    activeInner?.fill(0);
    activeInner = null;
    activeK?.fill(0);
    activeK = null;
    sessionKey?.fill(0);
    sessionKey = null;
    expectedM2?.fill(0);
    expectedM2 = null;
  };

  return {
    buildCmd0(): Uint8Array {
      if (disposed) throw new Error('sec2_handshake_disposed');
      return encodeSec2Cmd0(userBytes, ABytes);
    },

    async processResp0(resp0Bytes: Uint8Array): Promise<Uint8Array> {
      if (disposed) throw new Error('sec2_handshake_disposed');
      const msg = decodeSec2SessionMessage(resp0Bytes);
      if (msg.kind !== 'resp0' || msg.status !== 0 || msg.devicePubkey.byteLength === 0) {
        throw new Error('sec2_resp0_failed');
      }
      const B = bytesToBigInt(msg.devicePubkey);
      if (B % SRP_N_3072 === 0n) {
        throw new Error('sec2_invalid_B');
      }
      const BPad = bigIntToBytes(B, SRP_BYTE_LEN);
      const u = bytesToBigInt(await sha512(ABytes, BPad));
      if (disposed) throw new Error('sec2_handshake_disposed');
      if (u === 0n) {
        throw new Error('sec2_invalid_u');
      }
      const k = bytesToBigInt(await sha512(N_BYTES, G_BYTES));
      const inner = await sha512(`${username}:${password}`);
      activeInner = inner;
      let K: Uint8Array | null = null;
      try {
        if (disposed) throw new Error('sec2_handshake_disposed');
        const x = bytesToBigInt(await sha512(msg.deviceSalt, inner));
        const gx = modPow(SRP_G_3072, x, SRP_N_3072);
        const base = (((B - ((k * gx) % SRP_N_3072)) % SRP_N_3072) + SRP_N_3072) % SRP_N_3072;
        const S = modPow(base, a + u * x, SRP_N_3072);
        K = await sha512(bigIntToBytes(S, 0));
        activeK = K;
        if (disposed) throw new Error('sec2_handshake_disposed');
        const hn = await sha512(N_BYTES);
        const hg = await sha512(G_BYTES);
        const hng = new Uint8Array(64);
        for (let i = 0; i < 64; i += 1) {
          hng[i] = (hn[i] ?? 0) ^ (hg[i] ?? 0);
        }

        const M1 = await sha512(
          hng,
          await sha512(userBytes),
          msg.deviceSalt,
          ABytes,
          msg.devicePubkey,
          K,
        );
        const nextM2 = await sha512(ABytes, M1, K);
        if (disposed) {
          nextM2.fill(0);
          throw new Error('sec2_handshake_disposed');
        }
        expectedM2?.fill(0);
        sessionKey?.fill(0);
        expectedM2 = nextM2;
        sessionKey = new Uint8Array(K.subarray(0, SEC2_KEY_BYTES));
        return encodeSec2Cmd1(M1);
      } finally {
        inner.fill(0);
        if (activeInner === inner) activeInner = null;
        K?.fill(0);
        if (activeK === K) activeK = null;
      }
    },

    processResp1(resp1Bytes: Uint8Array): Sec2Cipher {
      if (disposed || !sessionKey || !expectedM2) {
        throw new Error('sec2_handshake_out_of_order');
      }
      const activeKey = sessionKey;
      const activeM2 = expectedM2;
      sessionKey = null;
      expectedM2 = null;
      try {
        const msg = decodeSec2SessionMessage(resp1Bytes);
        if (
          msg.kind !== 'resp1' ||
          msg.status !== 0 ||
          !constantTimeEqual(msg.deviceProof, activeM2) ||
          msg.deviceNonce.byteLength !== SEC2_NONCE_BYTES
        ) {
          throw new Error('sec2_auth_failed');
        }
        return new Sec2Cipher(activeKey, msg.deviceNonce);
      } finally {
        activeKey.fill(0);
        activeM2.fill(0);
      }
    },

    dispose,
  };
}
