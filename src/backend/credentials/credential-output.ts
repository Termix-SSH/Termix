import { secretReferences } from "../hosts/secret-references.js";
import { parseSharedSource } from "../hosts/host-normalizers.js";

export function formatCredentialOutput(
  credential: Record<string, unknown>,
): Record<string, unknown> {
  return {
    id: credential.id,
    name: credential.name,
    description: credential.description,
    folder: credential.folder,
    tags:
      typeof credential.tags === "string"
        ? credential.tags
          ? credential.tags.split(",").filter(Boolean)
          : []
        : [],
    pin: !!credential.pin,
    sortOrder: credential.sortOrder ?? null,
    authType: credential.authType,
    username: credential.username || null,
    hasPassword: !!credential.password,
    hasKeyPassword: !!credential.keyPassword,
    publicKey: credential.publicKey,
    hasCertPublicKey: !!credential.certPublicKey,
    // Public, and the form saves whatever it was given here.
    certPublicKey: credential.certPublicKey ?? null,
    secretChangedAt: credential.secretChangedAt ?? null,
    secretReminder: credential.secretReminder ?? null,
    ...secretReferences(credential, ["password", "key", "keyPassword"]),
    keyType: credential.keyType,
    detectedKeyType: credential.detectedKeyType,
    usageCount: credential.usageCount || 0,
    lastUsed: credential.lastUsed,
    createdAt: credential.createdAt,
    updatedAt: credential.updatedAt,
    localOnly: !!credential.localOnly,
    ...sharedCopyFields(credential.sharedSource),
  };
}

/**
 * On a linked desktop a shared copy sits among the user's own credentials.
 * Only a "manage" share lets a person see the secret in it.
 */
export function secretMayBeShown(credential: Record<string, unknown>): boolean {
  const shared = parseSharedSource(credential.sharedSource);
  return !shared || shared.permissionLevel === "manage";
}

/** A read-only copy of a credential shared with a linked desktop's account. */
function sharedCopyFields(value: unknown): Record<string, unknown> {
  const shared = parseSharedSource(value);
  if (!shared) return {};
  return {
    isShared: true,
    sharedCopy: true,
    ownerUsername: shared.owner || null,
    permissionLevel: shared.permissionLevel === "manage" ? "manage" : "use",
  };
}

export function formatSSHHostOutput(
  host: Record<string, unknown>,
): Record<string, unknown> {
  return {
    id: host.id,
    userId: host.userId,
    name: host.name,
    ip: host.ip,
    port: host.port,
    username: host.username,
    folder: host.folder,
    tags:
      typeof host.tags === "string"
        ? host.tags
          ? host.tags.split(",").filter(Boolean)
          : []
        : [],
    pin: !!host.pin,
    authType: host.authType,
    createdAt: host.createdAt,
    updatedAt: host.updatedAt,
  };
}
