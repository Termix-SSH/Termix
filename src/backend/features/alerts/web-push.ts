/**
 * Web Push with node:crypto: the server's own keys (VAPID, RFC 8292) and the
 * payload encryption the browser expects (RFC 8291, aes128gcm). The push
 * service in the middle only ever sees ciphertext.
 */

import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";
import type { FeatureContext } from "../types.js";

const KEY = "vapidKeys";
const CURVE = "prime256v1";
const RECORD_SIZE = 4096;
/** Push services refuse bodies over 4096 bytes; header and tag take the rest. */
export const MAX_PAYLOAD = 3000;
/** A contact address for the push service, which Apple insists on. */
const SUBJECT = "https://github.com/Termix-SSH/Termix";

export interface VapidKeys {
  /** The uncompressed point, base64url. Browsers subscribe with it. */
  publicKey: string;
  privateKey: string;
}

export function generateVapidKeys(): VapidKeys {
  const pair = createECDH(CURVE);
  pair.generateKeys();
  return {
    publicKey: pair.getPublicKey("base64url"),
    privateKey: pair.getPrivateKey("base64url"),
  };
}

/** The server's keys, made on first use and sealed. */
export function createVapidStore(
  ctx: Pick<FeatureContext, "kv" | "secrets">,
): () => Promise<VapidKeys> {
  async function load(): Promise<VapidKeys> {
    const stored = await ctx.kv.get(KEY);
    if (typeof stored === "string") {
      const plain = await ctx.secrets.unseal(stored);
      if (plain) return JSON.parse(plain) as VapidKeys;
    }
    const keys = generateVapidKeys();
    await ctx.kv.set(KEY, await ctx.secrets.seal(JSON.stringify(keys)));
    return keys;
  }
  let keys: Promise<VapidKeys> | null = null;
  return () =>
    (keys ??= load().catch((error) => {
      keys = null;
      throw error;
    }));
}

const json = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/** The Authorization header that proves the push comes from this server. */
export function vapidAuthorization(
  keys: VapidKeys,
  endpoint: string,
  now = Date.now(),
): string {
  const point = Buffer.from(keys.publicKey, "base64url");
  const key = createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      d: keys.privateKey,
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33).toString("base64url"),
    },
  });
  const unsigned = `${json({ typ: "JWT", alg: "ES256" })}.${json({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + 12 * 60 * 60,
    sub: SUBJECT,
  })}`;
  const signature = sign("sha256", Buffer.from(unsigned), {
    key,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  return `vapid t=${unsigned}.${signature}, k=${keys.publicKey}`;
}

function derive(
  secret: Buffer,
  salt: Buffer,
  info: Buffer | string,
  length: number,
): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, salt, info, length));
}

/**
 * Seals a payload for one browser. `fixed` is only for the test vector in
 * the RFC.
 */
export function encryptPayload(
  plaintext: Buffer,
  subscription: { p256dh: string; auth: string },
  fixed: { salt?: Buffer; privateKey?: Buffer } = {},
): Buffer {
  const theirs = Buffer.from(subscription.p256dh, "base64url");
  const auth = Buffer.from(subscription.auth, "base64url");
  const salt = fixed.salt ?? randomBytes(16);
  const pair = createECDH(CURVE);
  if (fixed.privateKey) pair.setPrivateKey(fixed.privateKey);
  else pair.generateKeys();
  const ours = pair.getPublicKey();

  const ikm = derive(
    pair.computeSecret(theirs),
    auth,
    Buffer.concat([Buffer.from("WebPush: info\0"), theirs, ours]),
    32,
  );
  const key = derive(ikm, salt, "Content-Encoding: aes128gcm\0", 16);
  const nonce = derive(ikm, salt, "Content-Encoding: nonce\0", 12);
  const cipher = createCipheriv("aes-128-gcm", key, nonce);

  const header = Buffer.alloc(5);
  header.writeUInt32BE(RECORD_SIZE, 0);
  header.writeUInt8(ours.length, 4);
  return Buffer.concat([
    salt,
    header,
    ours,
    // 0x02 marks the last record.
    cipher.update(Buffer.concat([plaintext, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}
