import crypto from "node:crypto";
import fs from "node:fs";

/**
 * Writes db.sqlite.encrypted the way 26.10 to 26.12 did. `header` changes
 * what the header says.
 */
export function sealDatabase(
  plain: Buffer,
  file: string,
  key: Buffer,
  header: Record<string, unknown> = {},
): void {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const sealed = Buffer.concat([cipher.update(plain), cipher.final()]);
  const json = Buffer.from(
    JSON.stringify({
      iv: iv.toString("hex"),
      tag: cipher.getAuthTag().toString("hex"),
      version: "v2",
      fingerprint: "termix-v2-systemcrypto",
      algorithm: "aes-256-gcm",
      keySource: "SystemCrypto",
      dataSize: sealed.length,
      ...header,
    }),
  );
  const length = Buffer.alloc(4);
  length.writeUInt32BE(json.length, 0);
  fs.writeFileSync(file, Buffer.concat([length, json, sealed]));
}
