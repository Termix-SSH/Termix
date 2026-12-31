import { parseSSHKey, type KeyInfo } from "./ssh-key-utils.js";
import { isUnsupportedKeyMessage } from "./unsupported-key.js";
import {
  isSecretReference,
  resolveSecretReference,
} from "./external-secrets.js";

/**
 * Checks a private key before it is saved. A secret reference (op://...) is
 * resolved when connecting, so it is stored as given: there is nothing to
 * parse yet, and parsing the reference itself always failed (#1394).
 */
export function parseKeyForStorage(
  key: string,
  passphrase?: string | null,
): KeyInfo & { reference: boolean } {
  if (isSecretReference(key) || isSecretReference(passphrase)) {
    return {
      success: true,
      privateKey: key.trim(),
      publicKey: "",
      keyType: "",
      reference: true,
    };
  }
  return {
    ...parseSSHKey(key, passphrase ?? undefined),
    reference: false,
  };
}

export function unreadableKeyMessage(error?: string): string {
  // A good key of a kind Termix cannot use is not an invalid one.
  if (error && isUnsupportedKeyMessage(error)) return error;
  return error
    ? `Invalid SSH key: ${error}`
    : "Unrecognized SSH key format. Use an OpenSSH, PEM, or PuTTY PPK v2 RSA/DSA private key.";
}

/** The real key and passphrase behind any references, for key helpers. */
export async function resolveKeyReferences(
  userId: string,
  key: string,
  passphrase?: string | null,
): Promise<{ key: string; passphrase?: string }> {
  const resolve = async (value: string) =>
    isSecretReference(value) ? resolveSecretReference(userId, value) : value;
  return {
    key: await resolve(key),
    passphrase: passphrase ? await resolve(passphrase) : undefined,
  };
}
