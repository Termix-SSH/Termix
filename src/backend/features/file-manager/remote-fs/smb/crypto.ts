import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

const ZERO_BLOCK = Buffer.alloc(16);

/** MD4 for the NT password hash. OpenSSL 3 no longer has it. */
export function md4(input: Buffer): Buffer {
  const length = input.length;
  const padded = Buffer.alloc((((length + 8) >> 6) + 1) * 64);
  input.copy(padded);
  padded[length] = 0x80;
  padded.writeUInt32LE((length << 3) >>> 0, padded.length - 8);
  padded.writeUInt32LE(length >>> 29, padded.length - 4);
  const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  const rotate = (n: number, by: number) => (n << by) | (n >>> (32 - by));
  const rounds = [
    {
      mix: (x: number, y: number, z: number) => (x & y) | (~x & z),
      add: 0,
      shift: [3, 7, 11, 19],
      order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    },
    {
      mix: (x: number, y: number, z: number) => (x & y) | (x & z) | (y & z),
      add: 0x5a827999,
      shift: [3, 5, 9, 13],
      order: [0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15],
    },
    {
      mix: (x: number, y: number, z: number) => x ^ y ^ z,
      add: 0x6ed9eba1,
      shift: [3, 9, 11, 15],
      order: [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15],
    },
  ];
  for (let at = 0; at < padded.length; at += 64) {
    let [a, b, c, d] = state;
    for (const { mix, add, shift, order } of rounds) {
      for (let i = 0; i < 16; i++) {
        const word = padded.readUInt32LE(at + order[i] * 4);
        const next = rotate((a + mix(b, c, d) + word + add) | 0, shift[i % 4]);
        [a, b, c, d] = [d, next, b, c];
      }
    }
    state[0] = (state[0] + a) | 0;
    state[1] = (state[1] + b) | 0;
    state[2] = (state[2] + c) | 0;
    state[3] = (state[3] + d) | 0;
  }
  const out = Buffer.alloc(16);
  state.forEach((word, i) => out.writeInt32LE(word, i * 4));
  return out;
}

/** RC4, only used to wrap the 16 byte NTLM session key. */
export function rc4(key: Buffer, data: Buffer): Buffer {
  const box = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + box[i] + key[i % key.length]) & 255;
    [box[i], box[j]] = [box[j], box[i]];
  }
  let i = 0;
  let j = 0;
  return Buffer.from(data).map((byte) => {
    i = (i + 1) & 255;
    j = (j + box[i]) & 255;
    [box[i], box[j]] = [box[j], box[i]];
    return byte ^ box[(box[i] + box[j]) & 255];
  }) as Buffer;
}

export function hmacMd5(key: Buffer, ...parts: Buffer[]): Buffer {
  const mac = createHmac("md5", key);
  for (const part of parts) mac.update(part);
  return mac.digest();
}

/** SP800-108 counter mode with HMAC-SHA256, the SMB 3 key derivation. */
export function deriveKey(
  key: Buffer,
  label: string,
  context: Buffer | string,
  bytes: 16 | 32,
): Buffer {
  const counter = Buffer.from([0, 0, 0, 1]);
  const bits = Buffer.alloc(4);
  bits.writeUInt32BE(bytes * 8);
  return createHmac("sha256", key)
    .update(counter)
    .update(`${label}\0`, "latin1")
    .update(Buffer.from([0]))
    .update(
      typeof context === "string"
        ? Buffer.from(`${context}\0`, "latin1")
        : context,
    )
    .update(bits)
    .digest()
    .subarray(0, bytes);
}

/** Shifts a block left by one bit, as the CMAC subkeys need. */
function double(block: Buffer): Buffer {
  const out = Buffer.alloc(16);
  for (let i = 0; i < 16; i++) {
    out[i] = (block[i] << 1) | (i < 15 ? block[i + 1] >> 7 : 0);
  }
  if (block[0] & 0x80) out[15] ^= 0x87;
  return out;
}

const xor = (a: Buffer, b: Buffer) => Buffer.from(a.map((n, i) => n ^ b[i]));

/** The last block of AES-CBC with a zero IV, which is a CBC-MAC. */
function cbcMac(key: Buffer, parts: Buffer[]): Buffer {
  const cipher = createCipheriv(
    key.length === 32 ? "aes-256-cbc" : "aes-128-cbc",
    key,
    ZERO_BLOCK,
  ).setAutoPadding(false);
  let last = ZERO_BLOCK;
  for (const part of parts) {
    const out = cipher.update(part);
    if (out.length >= 16) last = out.subarray(out.length - 16);
  }
  return Buffer.from(last);
}

export function aesCmac(key: Buffer, message: Buffer): Buffer {
  const first = double(cbcMac(key, [ZERO_BLOCK]));
  const cut = Math.max(0, Math.ceil(message.length / 16) - 1) * 16;
  const tail = message.subarray(cut);
  let last: Buffer;
  if (tail.length === 16) {
    last = xor(tail, first);
  } else {
    const padded = Buffer.alloc(16);
    tail.copy(padded);
    padded[tail.length] = 0x80;
    last = xor(padded, double(first));
  }
  return cbcMac(key, [message.subarray(0, cut), last]);
}

export const Cipher = {
  aes128Ccm: 1,
  aes128Gcm: 2,
  aes256Ccm: 3,
  aes256Gcm: 4,
} as const;

export const isGcm = (id: number) =>
  id === Cipher.aes128Gcm || id === Cipher.aes256Gcm;

export const cipherKeyBytes = (id: number): 16 | 32 =>
  id === Cipher.aes256Ccm || id === Cipher.aes256Gcm ? 32 : 16;

export const nonceBytes = (id: number) => (isGcm(id) ? 12 : 11);

/** Pads to whole blocks for the CBC-MAC. */
const pad16 = (length: number) => Buffer.alloc((16 - (length % 16)) % 16);

/**
 * AES-CCM with a 16 byte tag from CTR and CBC, since the desktop app's crypto
 * has no CCM. The nonce is always 11 bytes, so the length field is 4.
 */
function ccmTag(key: Buffer, nonce: Buffer, aad: Buffer, plain: Buffer) {
  const start = Buffer.alloc(16);
  start[0] = 0x40 | (((16 - 2) / 2) << 3) | (4 - 1);
  nonce.copy(start, 1);
  start.writeUInt32BE(plain.length, 12);
  const aadLength = Buffer.alloc(2);
  aadLength.writeUInt16BE(aad.length);
  return cbcMac(key, [
    start,
    aadLength,
    aad,
    pad16(aad.length + 2),
    plain,
    pad16(plain.length),
  ]);
}

function ccmStream(key: Buffer, nonce: Buffer) {
  const counter = Buffer.alloc(16);
  counter[0] = 4 - 1;
  nonce.copy(counter, 1);
  const stream = createCipheriv(
    key.length === 32 ? "aes-256-ctr" : "aes-128-ctr",
    key,
    counter,
  );
  // The first block of the key stream hides the tag.
  const mask = stream.update(ZERO_BLOCK);
  return { stream, mask };
}

export function seal(
  cipherId: number,
  key: Buffer,
  nonce: Buffer,
  aad: Buffer,
  plain: Buffer,
): { data: Buffer; tag: Buffer } {
  if (isGcm(cipherId)) {
    const cipher = createCipheriv(
      key.length === 32 ? "aes-256-gcm" : "aes-128-gcm",
      key,
      nonce,
    );
    cipher.setAAD(aad);
    const data = cipher.update(plain);
    cipher.final();
    return { data, tag: cipher.getAuthTag() };
  }
  const { stream, mask } = ccmStream(key, nonce);
  return {
    data: stream.update(plain),
    tag: xor(ccmTag(key, nonce, aad, plain), mask),
  };
}

/** The plain text, or null when the tag does not match. */
export function unseal(
  cipherId: number,
  key: Buffer,
  nonce: Buffer,
  aad: Buffer,
  data: Buffer,
  tag: Buffer,
): Buffer | null {
  if (isGcm(cipherId)) {
    const decipher = createDecipheriv(
      key.length === 32 ? "aes-256-gcm" : "aes-128-gcm",
      key,
      nonce,
      { authTagLength: 16 },
    );
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    const plain = decipher.update(data);
    try {
      decipher.final();
    } catch {
      return null;
    }
    return plain;
  }
  const { stream, mask } = ccmStream(key, nonce);
  const plain = stream.update(data);
  const expected = xor(ccmTag(key, nonce, aad, plain), mask);
  return timingSafeEqual(expected, tag) ? plain : null;
}

export { randomBytes };
