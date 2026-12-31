import crypto from "node:crypto";
import ssh2 from "ssh2";
import { DataCrypto } from "../crypto/data-crypto.js";
import {
  createCurrentCredentialRepository,
  createCurrentHostRepository,
} from "../database/repositories/factory.js";
import { isSecretManagerReference } from "../../types/secret-reference.js";
import { keyCostError } from "../hosts/key-cost.js";
import {
  keyWarnings,
  REUSED_ON_HOSTS,
  type CredentialHealth,
} from "../../types/credential-health.js";

type Row = Record<string, unknown>;

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** The saved public key, or the one read from the private key. */
function publicKeyOf(credential: Row): string | null {
  if (text(credential.publicKey)) return text(credential.publicKey);
  const key = text(credential.key);
  if (!key || keyCostError(key)) return null;
  const parsed = ssh2.utils.parseKey(
    key,
    text(credential.keyPassword) || undefined,
  );
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!first || first instanceof Error) return null;
  return `${first.type} ${first.getPublicSSH().toString("base64")}`;
}

/** The password a host signs in with, when it signs in with one. */
function hostPassword(host: Row, credential: Row | undefined): string {
  if (credential) {
    return (
      text(host.password) ||
      (credential.authType === "password" ? text(credential.password) : "")
    );
  }
  return host.authType === "password" ? text(host.password) : "";
}

/**
 * Weak keys and reused passwords in one person's own hosts and credentials.
 * Passwords are compared by a keyed hash made with their own data key, which
 * lives only for this call. Nothing about it is stored, and nobody else's rows
 * are read.
 */
export function findCredentialHealth(
  credentials: Row[],
  hosts: Row[],
  dataKey: Buffer,
): CredentialHealth {
  const own = credentials.filter((row) => !row.sharedSource);
  const byId = new Map(own.map((row) => [row.id, row]));
  const key = Buffer.from(
    crypto.hkdfSync("sha256", dataKey, "", "termix.password-reuse", 32),
  );
  const mark = (password: string) =>
    crypto.createHmac("sha256", key).update(password).digest("hex");

  const hostsByPassword = new Map<string, number>();
  for (const host of hosts) {
    if (host.sharedSource) continue;
    const password = hostPassword(host, byId.get(host.credentialId));
    // A secret manager reference is a pointer, not a password.
    if (!password || isSecretManagerReference(password)) continue;
    const hash = mark(password);
    hostsByPassword.set(hash, (hostsByPassword.get(hash) ?? 0) + 1);
  }

  const health: CredentialHealth = {};
  for (const credential of own) {
    const warnings = keyWarnings(
      publicKeyOf(credential),
      text(credential.certPublicKey),
    );
    const password = text(credential.password);
    const hostCount = password ? (hostsByPassword.get(mark(password)) ?? 0) : 0;
    const reusedOn = hostCount >= REUSED_ON_HOSTS ? hostCount : undefined;
    if (reusedOn) warnings.push("reused");
    if (!warnings.length) continue;
    health[String(credential.id)] = {
      warnings,
      ...(reusedOn ? { reusedOn } : {}),
    };
  }
  return health;
}

export async function credentialHealthFor(
  userId: string,
): Promise<CredentialHealth> {
  const dataKey = DataCrypto.getUserDataKey(userId);
  if (!dataKey) return {};
  const [credentials, hosts] = await Promise.all([
    createCurrentCredentialRepository().listDecryptedByUserId(userId),
    createCurrentHostRepository().listDecryptedByUserId(userId),
  ]);
  return findCredentialHealth(credentials, hosts, dataKey);
}
