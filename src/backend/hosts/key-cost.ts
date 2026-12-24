/** Limits on a private key file's unlock settings, far above the defaults. */
export const MAX_KEY_ROUNDS = 512;
const MAX_PKCS8_ITERATIONS = 10_000_000;
const MAX_PKCS8_WORK = 1_000_000_000;

const COST_ERROR =
  "This key asks for too much work to unlock. Save it again with fewer rounds, for example with ssh-keygen -p -a 100.";

/** The base64 between a key's two marker lines. */
function pemBody(key: string, label: string): Buffer | null {
  const begin = `-----BEGIN ${label}-----`;
  const start = key.indexOf(begin);
  const end = key.lastIndexOf(`-----END ${label}-----`);
  if (start < 0 || end < start) return null;
  return Buffer.from(key.slice(start + begin.length, end), "base64");
}

/** The bcrypt rounds of an OpenSSH key file, 0 when it names none. */
function openSshRounds(data: Buffer): number {
  // After the magic: cipher, kdf name, kdf options, each with its length.
  let at = 15;
  let field: Buffer = Buffer.alloc(0);
  for (let i = 0; i < 3; i++) {
    if (at + 4 > data.length) return 0;
    const length = data.readUInt32BE(at);
    field = data.subarray(at + 4, at + 4 + length);
    at += 4 + length;
  }
  if (field.length < 8) return 0;
  const salt = field.readUInt32BE(0);
  return salt + 8 <= field.length ? field.readUInt32BE(salt + 4) : 0;
}

/** Every number in a DER structure, without the contents of its strings. */
function derNumbers(data: Buffer, found: number[], depth = 0): number[] {
  let at = 0;
  while (at + 2 <= data.length && found.length < 32) {
    const tag = data[at];
    let length = data[at + 1];
    at += 2;
    if (length & 0x80) {
      const size = length & 0x7f;
      if (size < 1 || size > 4 || at + size > data.length) break;
      length = data.readUIntBE(at, size);
      at += size;
    }
    const value = data.subarray(at, at + length);
    at += length;
    if (tag === 0x30 && depth < 8) derNumbers(value, found, depth + 1);
    if (tag === 0x02) {
      found.push(value.length > 6 ? Infinity : parseInt(hex(value), 16) || 0);
    }
  }
  return found;
}

const hex = (value: Buffer) => value.toString("hex");

/** Why this key is not unlocked, or null when it is. */
export function keyCostError(key: string | Buffer): string | null {
  const text = String(key);
  const openSsh = pemBody(text, "OPENSSH PRIVATE KEY");
  if (openSsh && openSshRounds(openSsh) > MAX_KEY_ROUNDS) return COST_ERROR;

  const pkcs8 = pemBody(text, "ENCRYPTED PRIVATE KEY");
  if (pkcs8) {
    const numbers = derNumbers(pkcs8, []);
    const work = numbers.reduce((total, n) => total * Math.max(n, 1), 1);
    if (
      numbers.some((n) => n > MAX_PKCS8_ITERATIONS) ||
      work > MAX_PKCS8_WORK
    ) {
      return COST_ERROR;
    }
  }
  return null;
}
