import { createHash } from "node:crypto";
import { hmacMd5, md4, randomBytes, rc4 } from "./crypto.js";
import {
  badAnswer,
  nowFileTime,
  pack,
  Reader,
  sliceAt,
  utf16,
} from "./wire.js";

/** NTLMv2 inside SPNEGO, from MS-NLMP and RFC 4178. NTLMv1 is not offered. */

const SIGNATURE = Buffer.from("NTLMSSP\0", "latin1");
const Ntlm = {
  unicode: 0x1,
  requestTarget: 0x4,
  sign: 0x10,
  ntlm: 0x200,
  anonymous: 0x800,
  alwaysSign: 0x8000,
  extendedSecurity: 0x80000,
  targetInfo: 0x800000,
  version: 0x2000000,
  key128: 0x20000000,
  keyExchange: 0x40000000,
} as const;
const WANTED =
  Ntlm.unicode |
  Ntlm.requestTarget |
  Ntlm.sign |
  Ntlm.ntlm |
  Ntlm.alwaysSign |
  Ntlm.extendedSecurity |
  Ntlm.targetInfo |
  Ntlm.version |
  Ntlm.key128 |
  Ntlm.keyExchange;
/** Windows 10, NTLM revision 15. */
const VERSION = Buffer.from([10, 0, 0, 0, 0, 0, 0, 15]);

const Av = { end: 0, flags: 6, timestamp: 7 } as const;

const der = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  const n = body.length;
  const length =
    n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
};
const SPNEGO_OID = Buffer.from("06062b0601050502", "hex");
const NTLM_OID = Buffer.from("060a2b06010401823702020a", "hex");

const MECHANISMS = der(0x30, NTLM_OID);

/**
 * Signs the list of login kinds we offered. Newer servers ask for it before
 * they accept the login.
 */
function signMechanisms(sessionKey: Buffer, wrapKey: boolean): Buffer {
  const key = (use: string) =>
    createHash("md5")
      .update(sessionKey)
      .update(`session key to client-to-server ${use} key magic constant\0`)
      .digest();
  const sequence = Buffer.alloc(4);
  let sum = hmacMd5(key("signing"), sequence, MECHANISMS).subarray(0, 8);
  if (wrapKey) sum = rc4(key("sealing"), sum);
  return Buffer.concat([Buffer.from([1, 0, 0, 0]), sum, sequence]);
}

export function negotiateToken(): { raw: Buffer; token: Buffer } {
  const raw = pack(
    ["raw", SIGNATURE],
    ["u32", 1],
    ["u32", WANTED],
    ["zero", 16],
    ["raw", VERSION],
  );
  const token = der(
    0x60,
    SPNEGO_OID,
    der(0xa0, der(0x30, der(0xa0, MECHANISMS), der(0xa2, der(0x04, raw)))),
  );
  return { raw, token };
}

export interface NtlmLogin {
  domain: string;
  username: string;
  password: string;
}

/** The answer to the server's challenge, and the key both sides now share. */
export function authenticateToken(
  login: NtlmLogin,
  negotiate: Buffer,
  serverToken: Buffer,
): { token: Buffer; sessionKey: Buffer } {
  // The challenge sits inside SPNEGO. Its own offsets start at its signature.
  const from = serverToken.indexOf(SIGNATURE);
  if (from < 0) throw badAnswer();
  const challenge = serverToken.subarray(from);
  const read = new Reader(challenge, 8);
  if (read.u32() !== 2) throw badAnswer();
  read.skip(8);
  const flags = WANTED & read.u32();
  const serverChallenge = read.bytes(8);
  const infoLength = read.skip(8).u16();
  const info = sliceAt(challenge, read.skip(2).u32(), infoLength);

  const anonymous = !login.username;
  const user = utf16(login.username);
  const domain = utf16(login.domain);
  let lm: Buffer = Buffer.alloc(1);
  let nt: Buffer = Buffer.alloc(0);
  let baseKey: Buffer = Buffer.alloc(16);
  let useMic = false;

  if (!anonymous) {
    const target = targetInfo(info);
    useMic = target.time !== null;
    const key = hmacMd5(
      md4(utf16(login.password)),
      utf16(login.username.toUpperCase()),
      domain,
    );
    const clientChallenge = randomBytes(8);
    const blob = pack(
      ["u8", 1],
      ["u8", 1],
      ["zero", 6],
      ["u64", target.time ?? nowFileTime()],
      ["raw", clientChallenge],
      ["zero", 4],
      ["raw", target.pairs],
      ["zero", 4],
    );
    const proof = hmacMd5(key, serverChallenge, blob);
    nt = Buffer.concat([proof, blob]);
    // A server that sends its time wants no LMv2 answer.
    lm = useMic
      ? Buffer.alloc(24)
      : Buffer.concat([
          hmacMd5(key, serverChallenge, clientChallenge),
          clientChallenge,
        ]);
    baseKey = hmacMd5(key, proof);
  }

  let sessionKey = baseKey;
  let wrapped: Buffer = Buffer.alloc(0);
  if (flags & Ntlm.keyExchange) {
    sessionKey = randomBytes(16);
    wrapped = rc4(baseKey, sessionKey);
  }

  const start = 88;
  const payload: Buffer[] = [];
  let offset = start;
  const field = (value: Buffer): Buffer => {
    const out = pack(
      ["u16", value.length],
      ["u16", value.length],
      ["u32", offset],
    );
    payload.push(value);
    offset += value.length;
    return out;
  };
  const fields = [lm, nt, domain, user, utf16("TERMIX"), wrapped].map(field);
  const message = Buffer.concat([
    SIGNATURE,
    pack(["u32", 3]),
    ...fields,
    pack(["u32", (flags | (anonymous ? Ntlm.anonymous : 0)) >>> 0]),
    VERSION,
    Buffer.alloc(16),
    ...payload,
  ]);
  if (useMic) {
    hmacMd5(sessionKey, negotiate, challenge, message).copy(message, 72);
  }
  return {
    token: der(
      0xa1,
      der(
        0x30,
        der(0xa2, der(0x04, message)),
        ...(anonymous
          ? []
          : [
              der(
                0xa3,
                der(
                  0x04,
                  signMechanisms(sessionKey, (flags & Ntlm.keyExchange) !== 0),
                ),
              ),
            ]),
      ),
    ),
    sessionKey,
  };
}

/** Copies the server's info pairs and says that our answer is signed. */
function targetInfo(info: Buffer): { pairs: Buffer; time: bigint | null } {
  const kept: Buffer[] = [];
  let time: bigint | null = null;
  const read = new Reader(info);
  for (let left = info.length; left >= 4;) {
    const id = read.u16();
    const length = read.u16();
    if (id === Av.end) break;
    const value = read.bytes(length);
    left -= 4 + length;
    if (id === Av.timestamp && length === 8) time = value.readBigUInt64LE(0);
    if (id !== Av.flags) {
      kept.push(pack(["u16", id], ["u16", length], ["raw", value]));
    }
  }
  if (time !== null) kept.push(pack(["u16", Av.flags], ["u16", 4], ["u32", 2]));
  kept.push(pack(["u16", Av.end], ["u16", 0]));
  return { pairs: Buffer.concat(kept), time };
}
