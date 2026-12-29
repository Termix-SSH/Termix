import { createHash, createPrivateKey } from "node:crypto";
import { getErrorMessage } from "../utils/error-message.js";
import { toOpenSshPrivateKey } from "./openssh-key.js";
import ssh2Pkg from "ssh2";
import { ExpiringMap } from "../utils/expiring-map.js";
import { keyCostError } from "./key-cost.js";
import {
  unsupportedKeyMessage,
  unsupportedKeyType,
} from "./unsupported-key.js";

const ssh2Utils = ssh2Pkg.utils;

function detectKeyTypeFromContent(keyContent: string): string {
  const content = keyContent.trim();

  if (content.includes("-----BEGIN OPENSSH PRIVATE KEY-----")) {
    if (
      content.includes("ssh-ed25519") ||
      content.includes("AAAAC3NzaC1lZDI1NTE5")
    ) {
      return "ssh-ed25519";
    }
    if (content.includes("ssh-rsa") || content.includes("AAAAB3NzaC1yc2E")) {
      return "ssh-rsa";
    }
    if (content.includes("ecdsa-sha2-nistp256")) {
      return "ecdsa-sha2-nistp256";
    }
    if (content.includes("ecdsa-sha2-nistp384")) {
      return "ecdsa-sha2-nistp384";
    }
    if (content.includes("ecdsa-sha2-nistp521")) {
      return "ecdsa-sha2-nistp521";
    }

    try {
      const base64Content = content
        .replace("-----BEGIN OPENSSH PRIVATE KEY-----", "")
        .replace("-----END OPENSSH PRIVATE KEY-----", "")
        .replace(/\s/g, "");

      const decoded = Buffer.from(base64Content, "base64").toString("binary");

      if (decoded.includes("ssh-rsa")) {
        return "ssh-rsa";
      }
      if (decoded.includes("ssh-ed25519")) {
        return "ssh-ed25519";
      }
      if (decoded.includes("ecdsa-sha2-nistp256")) {
        return "ecdsa-sha2-nistp256";
      }
      if (decoded.includes("ecdsa-sha2-nistp384")) {
        return "ecdsa-sha2-nistp384";
      }
      if (decoded.includes("ecdsa-sha2-nistp521")) {
        return "ecdsa-sha2-nistp521";
      }

      return "ssh-rsa";
    } catch {
      return "ssh-rsa";
    }
  }

  if (content.includes("-----BEGIN RSA PRIVATE KEY-----")) {
    return "ssh-rsa";
  }
  if (content.includes("-----BEGIN DSA PRIVATE KEY-----")) {
    return "ssh-dss";
  }
  if (content.includes("-----BEGIN EC PRIVATE KEY-----")) {
    return "ecdsa-sha2-nistp256";
  }

  if (content.includes("-----BEGIN PRIVATE KEY-----")) {
    try {
      const base64Content = content
        .replace("-----BEGIN PRIVATE KEY-----", "")
        .replace("-----END PRIVATE KEY-----", "")
        .replace(/\s/g, "");

      const decoded = Buffer.from(base64Content, "base64");
      const decodedString = decoded.toString("binary");

      if (decodedString.includes("1.2.840.113549.1.1.1")) {
        return "ssh-rsa";
      } else if (decodedString.includes("1.2.840.10045.2.1")) {
        if (decodedString.includes("1.2.840.10045.3.1.7")) {
          return "ecdsa-sha2-nistp256";
        }
        return "ecdsa-sha2-nistp256";
      } else if (decodedString.includes("1.3.101.112")) {
        return "ssh-ed25519";
      }
    } catch {
      // expected - base64 decode may fail for some key formats
    }

    if (content.length < 800) {
      return "ssh-ed25519";
    } else if (content.length > 1600) {
      return "ssh-rsa";
    } else {
      return "ecdsa-sha2-nistp256";
    }
  }

  return "unknown";
}

export interface KeyInfo {
  privateKey: string;
  publicKey: string;
  keyType: string;
  success: boolean;
  error?: string;
}

const PUTTY_PRIVATE_KEY_RE = /^PuTTY-User-Key-File-(\d+):\s*(.+)$/m;

function normalizePrivateKeyText(privateKeyData: string): string {
  return privateKeyData.trim().replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function getUnsupportedPrivateKeyError(privateKeyData: string): string {
  const puttyMatch = PUTTY_PRIVATE_KEY_RE.exec(privateKeyData.trim());
  if (puttyMatch) {
    const [, version, type] = puttyMatch;
    return `Unsupported PuTTY PPK v${version} private key format (${type}). Convert the key to OpenSSH format with PuTTYgen, or use a PuTTY PPK v2 RSA/DSA key.`;
  }

  return "Unsupported private key format. Use an OpenSSH, PEM, or PuTTY PPK v2 RSA/DSA private key.";
}

const SECURITY_KEY_ERROR =
  "This is a security key (FIDO2) key file. It only holds a handle, so the key itself must sign on your device. Load it with ssh-add and use SSH agent authentication in the desktop app.";

/** An OpenSSH private key file for a FIDO2 security key (sk-ssh-ed25519, sk-ecdsa). */
export function isSecurityKeyFile(privateKeyData: string): boolean {
  const [, afterBegin] = privateKeyData.split(
    "-----BEGIN OPENSSH PRIVATE KEY-----",
    2,
  );
  const end = afterBegin?.indexOf("-----END OPENSSH PRIVATE KEY-----") ?? -1;
  if (end < 0) return false;
  try {
    const body = Buffer.from(
      afterBegin.slice(0, end).replace(/\s+/g, ""),
      "base64",
    );
    return /sk-(?:ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com/.test(
      body.toString("latin1"),
    );
  } catch {
    return false;
  }
}

// Unlocking an OpenSSH key runs bcrypt on the main thread (about a second per
// try), and every connect used to do it 3 or more times. Keep the unlocked copy
// in memory for a short while so a burst of connects pays for it once.
const UNLOCKED_KEY_TTL_MS = 15 * 60 * 1000;
const UNLOCKED_KEY_MAX = 64;
const unlockedKeys = new ExpiringMap<string>(
  UNLOCKED_KEY_TTL_MS,
  UNLOCKED_KEY_MAX,
);

function unlockOpenSSHKey(cleanKey: string, passphrase?: string): string {
  if (
    !passphrase ||
    !cleanKey.startsWith("-----BEGIN OPENSSH PRIVATE KEY-----")
  )
    return cleanKey;
  const id = createHash("sha256")
    .update(cleanKey)
    .update("\n")
    .update(passphrase)
    .digest("hex");
  const hit = unlockedKeys.get(id);
  if (hit !== undefined) return hit;
  let text: string;
  try {
    const parsed = ssh2Utils.parseKey(cleanKey, passphrase);
    if (parsed instanceof Error) return cleanKey;
    text = toOpenSshPrivateKey(createPrivateKey(parsed.getPrivatePEM()));
  } catch {
    // A key type Node cannot rewrite, like DSA; ssh2 unlocks it each time.
    return cleanKey;
  }
  if (ssh2Utils.parseKey(text) instanceof Error) return cleanKey;
  unlockedKeys.set(id, text);
  return text;
}

export function clearUnlockedKeyCache(): void {
  unlockedKeys.clear();
}

export function preparePrivateKeyForSSH2(
  privateKeyData: string,
  passphrase?: string,
): Buffer {
  if (isSecurityKeyFile(privateKeyData)) throw new Error(SECURITY_KEY_ERROR);
  const refused = refusedKeyReason(privateKeyData);
  if (refused) throw new Error(refused);
  let cleanKey = unlockOpenSSHKey(
    normalizePrivateKeyText(privateKeyData),
    passphrase,
  );
  if (
    /^-----BEGIN (?:ENCRYPTED )?PRIVATE KEY-----/.test(cleanKey) &&
    ssh2Utils.parseKey(cleanKey, passphrase) instanceof Error
  ) {
    try {
      cleanKey = toOpenSshPrivateKey(
        createPrivateKey({ key: cleanKey, format: "pem", passphrase }),
      );
    } catch {
      throw new Error(
        cleanKey.startsWith("-----BEGIN ENCRYPTED PRIVATE KEY-----")
          ? "Could not decrypt PKCS#8 private key; check the passphrase"
          : "Invalid or unsupported PKCS#8 private key",
      );
    }
    const parsed = ssh2Utils.parseKey(cleanKey);
    if (parsed instanceof Error) throw parsed;
  }
  const keyInfo = parseSSHKey(cleanKey, passphrase);

  if (!keyInfo.success) {
    throw new Error(keyInfo.error || getUnsupportedPrivateKeyError(cleanKey));
  }

  return Buffer.from(cleanKey, "utf8");
}

export function isPrivateKeyPassphraseError(error: unknown): boolean {
  return /passphrase/i.test(getErrorMessage(error, ""));
}

/** The "type base64" line of a parsed key, or "" when it can't be had. */
function publicKeyLine(
  keyType: string,
  key: { getPublicSSH: () => unknown },
): string {
  try {
    const buffer = key.getPublicSSH();
    return Buffer.isBuffer(buffer)
      ? `${keyType} ${buffer.toString("base64")}`
      : "";
  } catch {
    return "";
  }
}

/** Why a key is turned down before anything tries to read it. */
function refusedKeyReason(privateKeyData: string): string | null {
  const type = unsupportedKeyType(privateKeyData);
  return type ? unsupportedKeyMessage(type) : keyCostError(privateKeyData);
}

export function parseSSHKey(
  privateKeyData: string,
  passphrase?: string,
): KeyInfo {
  const refused = refusedKeyReason(privateKeyData);
  if (refused) {
    return {
      privateKey: privateKeyData,
      publicKey: "",
      keyType: "unknown",
      success: false,
      error: refused,
    };
  }
  try {
    const cleanKey = normalizePrivateKeyText(privateKeyData);
    let keyType = "unknown";
    let publicKey = "";
    let useSSH2 = false;

    if (ssh2Utils && typeof ssh2Utils.parseKey === "function") {
      try {
        const parsedKey = ssh2Utils.parseKey(cleanKey, passphrase);

        if (parsedKey instanceof Error) {
          throw parsedKey;
        } else {
          if (parsedKey.type) {
            keyType = parsedKey.type;
          }

          publicKey = publicKeyLine(keyType, parsedKey);

          useSSH2 = true;
        }
      } catch {
        // expected - ssh2 key parsing may fail
      }
    }

    if (!useSSH2) {
      keyType = detectKeyTypeFromContent(cleanKey);

      publicKey = "";
    }

    return {
      privateKey: cleanKey,
      publicKey,
      keyType,
      success: keyType !== "unknown",
      error:
        keyType === "unknown"
          ? getUnsupportedPrivateKeyError(cleanKey)
          : undefined,
    };
  } catch (error) {
    try {
      const cleanKey = normalizePrivateKeyText(privateKeyData);
      const fallbackKeyType = detectKeyTypeFromContent(cleanKey);
      if (fallbackKeyType !== "unknown") {
        return {
          privateKey: cleanKey,
          publicKey: "",
          keyType: fallbackKeyType,
          success: true,
        };
      }
    } catch {
      // expected - fallback key type detection may fail
    }

    const parserError = getErrorMessage(error, "");
    const isPuttyKey = PUTTY_PRIVATE_KEY_RE.test(privateKeyData.trim());

    return {
      privateKey: privateKeyData,
      publicKey: "",
      keyType: "unknown",
      success: false,
      error:
        isPuttyKey && /unsupported|parse|format/i.test(parserError)
          ? getUnsupportedPrivateKeyError(privateKeyData)
          : parserError || getUnsupportedPrivateKeyError(privateKeyData),
    };
  }
}
