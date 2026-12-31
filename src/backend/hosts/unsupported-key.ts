/**
 * Key types OpenSSH has that the SSH library cannot read or check yet, so a
 * person is told that instead of getting a parse or handshake error.
 */

const UNSUPPORTED = /^(?:sk-)?ssh-mldsa[a-z0-9@.-]*$/;
const PUBLIC_LINE = /(?:^|\s)((?:sk-)?ssh-mldsa[a-z0-9@.-]*)[ \t]+AAAA/;
const PRIVATE_BEGIN = "-----BEGIN OPENSSH PRIVATE KEY-----";
const PRIVATE_END = "-----END OPENSSH PRIVATE KEY-----";
const MAGIC = "openssh-key-v1\0";
const PREFIX = "This key type is not supported yet";

export function unsupportedKeyMessage(type: string): string {
  return `${PREFIX} (${type}). Use an Ed25519, ECDSA or RSA key.`;
}

export function isUnsupportedKeyMessage(message: string): boolean {
  return message.startsWith(PREFIX);
}

/** The public half of an OpenSSH private key, readable without a passphrase. */
function typeInPrivateKey(text: string): string | null {
  const start = text.indexOf(PRIVATE_BEGIN);
  const end = text.indexOf(PRIVATE_END);
  if (start < 0 || end < start) return null;
  const data = Buffer.from(
    text.slice(start + PRIVATE_BEGIN.length, end).replace(/\s+/g, ""),
    "base64",
  );
  if (data.toString("latin1", 0, MAGIC.length) !== MAGIC) return null;
  let at = MAGIC.length;
  const next = (): Buffer | null => {
    if (at + 4 > data.length) return null;
    const length = data.readUInt32BE(at);
    const from = at + 4;
    at = from + length;
    return at <= data.length ? data.subarray(from, at) : null;
  };
  // Cipher, KDF and its options, then the number of keys.
  if (!next() || !next() || !next()) return null;
  at += 4;
  const publicKey = next();
  if (!publicKey || publicKey.length < 4) return null;
  return publicKey.toString("latin1", 4, 4 + publicKey.readUInt32BE(0));
}

/** The type of a pasted key Termix cannot use, or null for any other text. */
export function unsupportedKeyType(text: string): string | null {
  const line = PUBLIC_LINE.exec(text);
  if (line) return line[1];
  const type = typeInPrivateKey(text);
  return type && UNSUPPORTED.test(type) ? type : null;
}

/**
 * ssh2 does not say what the server offered, so a handshake with no host key
 * in common gets the likely reason added. The first words stay, the web UI
 * matches on them.
 */
export function explainHostKeyError<T extends Error>(error: T): T {
  if (/no matching host key format$/.test(error.message)) {
    error.message +=
      ". Termix supports none of the server's host key types (ssh-mldsa44-ed25519 is not supported yet)";
  }
  return error;
}
