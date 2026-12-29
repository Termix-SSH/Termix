/** SSH wire format: a length, then the bytes. */
export function field(value: string | Buffer): Buffer {
  const bytes = Buffer.from(value);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes]);
}

function uint64(value: bigint): Buffer {
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(value);
  return out;
}

export const line = (type: string, ...parts: Buffer[]) =>
  `${type} ${Buffer.concat([field(type), ...parts]).toString("base64")} x`;

/** An SSH user certificate with these times, in seconds. */
export function certificate(
  validBefore: bigint,
  signedWith: string,
  validAfter = 0n,
): string {
  const empty = field("");
  return line(
    "ssh-ed25519-cert-v01@openssh.com",
    field("nonce"),
    field("public key"),
    uint64(1n),
    Buffer.from([0, 0, 0, 1]),
    field("id"),
    empty,
    uint64(validAfter),
    uint64(validBefore),
    empty,
    empty,
    empty,
    field("ca key"),
    field(Buffer.concat([field(signedWith), field("signature")])),
  );
}
