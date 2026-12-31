import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from "node:crypto";

/** A hosts backup file: the export, sealed with a passphrase. */
interface BackupEnvelope {
  termix: "hosts-backup";
  v: 1;
  kdf: "scrypt";
  n: number;
  salt: string;
  iv: string;
  tag: string;
  data: string;
}

const N = 1 << 15;
const KEY_BYTES = 32;

function keyFor(passphrase: string, salt: Buffer, n: number): Buffer {
  return scryptSync(passphrase, salt, KEY_BYTES, {
    N: n,
    r: 8,
    p: 1,
    maxmem: 128 * n * 8 * 2,
  });
}

export function sealBackup(plain: string, passphrase: string): string {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(passphrase, salt, N), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const envelope: BackupEnvelope = {
    termix: "hosts-backup",
    v: 1,
    kdf: "scrypt",
    n: N,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
  return JSON.stringify(envelope);
}

class BackupPassphraseError extends Error {}

export function openBackup(text: string, passphrase: string): string {
  let envelope: BackupEnvelope;
  try {
    envelope = JSON.parse(text) as BackupEnvelope;
  } catch {
    throw new Error("This is not a Termix hosts backup");
  }
  if (envelope?.termix !== "hosts-backup" || envelope.v !== 1) {
    throw new Error("This is not a Termix hosts backup");
  }
  // The file says how hard its key is to make, up to 4 times what we write.
  const n = Number(envelope.n);
  const [salt, iv, tag, data] = [
    envelope.salt,
    envelope.iv,
    envelope.tag,
    envelope.data,
  ].map((value) =>
    typeof value === "string" ? Buffer.from(value, "base64") : null,
  );
  if (
    !Number.isInteger(Math.log2(n)) ||
    n < 1 << 14 ||
    n > 1 << 17 ||
    !salt ||
    iv?.length !== 12 ||
    tag?.length !== 16 ||
    !data
  ) {
    throw new Error("This backup is damaged");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    keyFor(passphrase, salt, n),
    iv,
  );
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(data), decipher.final()]).toString(
      "utf8",
    );
  } catch {
    throw new BackupPassphraseError(
      "The passphrase is wrong. For an older backup, type the passphrase it was made with and restore again",
    );
  }
}
