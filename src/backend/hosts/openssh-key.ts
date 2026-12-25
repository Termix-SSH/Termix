import { randomBytes, type KeyObject } from "node:crypto";

const CURVES: Record<string, string> = {
  "P-256": "nistp256",
  "P-384": "nistp384",
  "P-521": "nistp521",
};

function field(value: Buffer | string): Buffer {
  const data = Buffer.from(value as string);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, data]);
}

/** A positive number: no leading zeros, one zero byte when the top bit is set. */
function mpint(value: Buffer): Buffer {
  let start = 0;
  while (start < value.length - 1 && value[start] === 0) start++;
  const data = value.subarray(start);
  return field(data[0] & 0x80 ? Buffer.concat([Buffer.alloc(1), data]) : data);
}

/** The public and private halves in the order ssh-keygen writes them. */
function keyFields(key: KeyObject): { pub: Buffer; priv: Buffer } {
  const jwk = key.export({ format: "jwk" });
  const part = (name: keyof typeof jwk) =>
    Buffer.from(String(jwk[name] ?? ""), "base64url");
  if (jwk.kty === "RSA") {
    const type = field("ssh-rsa");
    const [n, e] = [mpint(part("n")), mpint(part("e"))];
    return {
      pub: Buffer.concat([type, e, n]),
      priv: Buffer.concat([
        type,
        n,
        e,
        ...(["d", "qi", "p", "q"] as const).map((name) => mpint(part(name))),
      ]),
    };
  }
  if (jwk.kty === "EC" && CURVES[jwk.crv ?? ""]) {
    const curve = CURVES[jwk.crv!];
    const point = Buffer.concat([Buffer.from([4]), part("x"), part("y")]);
    const pub = Buffer.concat([
      field(`ecdsa-sha2-${curve}`),
      field(curve),
      field(point),
    ]);
    return { pub, priv: Buffer.concat([pub, mpint(part("d"))]) };
  }
  if (jwk.kty === "OKP" && jwk.crv === "Ed25519") {
    const pub = Buffer.concat([field("ssh-ed25519"), field(part("x"))]);
    const secret = Buffer.concat([part("d"), part("x")]);
    return { pub, priv: Buffer.concat([pub, field(secret)]) };
  }
  throw new Error("This key type has no OpenSSH form");
}

/** An RSA, NIST curve or Ed25519 key as an OpenSSH file with no passphrase. */
export function toOpenSshPrivateKey(key: KeyObject): string {
  const { pub, priv } = keyFields(key);
  const check = randomBytes(4);
  const body = Buffer.concat([check, check, priv, field("")]);
  const padding = Buffer.from(
    Array.from({ length: (8 - (body.length % 8)) % 8 }, (_, i) => i + 1),
  );
  const count = Buffer.from([0, 0, 0, 1]);
  const file = Buffer.concat([
    Buffer.from("openssh-key-v1\0"),
    field("none"),
    field("none"),
    field(""),
    count,
    field(pub),
    field(Buffer.concat([body, padding])),
  ]);
  const lines = file.toString("base64").match(/.{1,70}/g)!;
  return `-----BEGIN OPENSSH PRIVATE KEY-----\n${lines.join("\n")}\n-----END OPENSSH PRIVATE KEY-----\n`;
}
