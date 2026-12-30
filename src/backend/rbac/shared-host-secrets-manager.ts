import { getErrorMessage } from "../utils/error-message.js";
import {
  createCurrentHostResolutionRepository,
  createCurrentRbacAccessRepository,
  createCurrentRoleRepository,
  createCurrentSharedHostSecretsRepository,
} from "../database/repositories/factory.js";
import type {
  SharedHostSecretRecord,
  ShareProtocol,
} from "../database/repositories/shared-host-secrets-repository.js";
import type { HostResolutionHostRecord } from "../database/repositories/host-resolution-repository.js";
import { DataCrypto } from "../crypto/data-crypto.js";
import { FieldCrypto } from "../crypto/field-crypto.js";
import { sharedHostSecretRecordId } from "../crypto/sealed-record-ids.js";
import { databaseLogger } from "../logging/logger.js";
import { findUsableCredential } from "../hosts/usable-credential.js";
import { listProtocolLogins } from "../hosts/protocol-auth/logins.js";

export interface SharedSecretData {
  username?: string;
  authType: string;
  password?: string;
  key?: string;
  keyPassword?: string;
  keyType?: string;
  domain?: string;
  /** A plugin protocol's declared credential fields, or SSH's certificate. */
  fields?: Record<string, string>;
}

interface ProtocolSnapshot {
  protocol: ShareProtocol;
  sourceType: "credential" | "inline";
  originalCredentialId: number | null;
  data: SharedSecretData;
}

const snapshotRecordId = (
  hostAccessId: number,
  targetUserId: string,
  protocol: ShareProtocol,
): string => sharedHostSecretRecordId(hostAccessId, targetUserId, protocol);

// SSH follows its own switch. A plugin protocol's switch is that plugin's
// host setting, and the editor removes a protocol's login when it is
// switched off, so a snapshot is taken whenever a login is stored.
function sshEnabled(host: HostResolutionHostRecord): boolean {
  const ct = host.connectionType;
  return host.enableSsh !== false && (!ct || ct === "ssh");
}

/**
 * A snapshot's protocol fields. Snapshots taken before 2.9.0 kept a domain
 * in its own column and nothing else.
 */
function parseFields(
  value: string | undefined,
  legacyDomain: string | undefined,
): Record<string, string> | undefined {
  if (value) {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, string>;
      }
    } catch {
      // Unreadable fields are left out.
    }
  }
  return legacyDomain ? { domain: legacyDomain } : undefined;
}

/** The owner's SSH login for the people the host is shared with. */
async function sshSnapshot(
  host: HostResolutionHostRecord,
  ownerId: string,
): Promise<ProtocolSnapshot | null> {
  if (!sshEnabled(host) || !host.shareSshAuth) return null;
  if (host.credentialId) {
    const credential = await findUsableCredential(host.credentialId, ownerId);
    if (!credential) return null;
    return {
      protocol: "ssh",
      sourceType: "credential",
      originalCredentialId: host.credentialId,
      data: {
        username: credential.username || undefined,
        authType: credential.authType,
        password: credential.password || undefined,
        key: credential.privateKey || credential.key || undefined,
        keyPassword: credential.keyPassword || undefined,
        keyType: credential.keyType || undefined,
        fields: credential.certPublicKey
          ? { certPublicKey: credential.certPublicKey }
          : undefined,
      },
    };
  }
  const saved =
    (host.authType === "password" && host.password) ||
    (host.authType === "key" && host.key);
  if (!saved) return null;
  return {
    protocol: "ssh",
    sourceType: "inline",
    originalCredentialId: null,
    data: {
      username: host.username || undefined,
      authType: host.authType,
      password: host.password || undefined,
      key: host.key || undefined,
      keyPassword: host.keyPassword || undefined,
      keyType: host.keyType || undefined,
    },
  };
}

// Per-recipient copies of connection secrets, re-encrypted under the
// recipient's DEK. SSH authentication is copied only when the host owner
// explicitly opts in; recipient-owned credential overrides remain separate.
class SharedHostSecretsManager {
  private static instance: SharedHostSecretsManager;

  private constructor() {}

  static getInstance(): SharedHostSecretsManager {
    if (!this.instance) {
      this.instance = new SharedHostSecretsManager();
    }
    return this.instance;
  }

  async snapshotForUser(
    hostAccessId: number,
    hostId: number,
    targetUserId: string,
    ownerId: string,
  ): Promise<void> {
    if (targetUserId === ownerId) return;
    try {
      DataCrypto.validateUserAccess(targetUserId);
      await this.writeSnapshots(
        hostAccessId,
        targetUserId,
        await this.readLogins(hostId, ownerId),
      );
    } catch (error) {
      databaseLogger.error("Failed to snapshot shared host secrets", error, {
        operation: "shared_host_secrets_snapshot",
        hostAccessId,
        hostId,
        targetUserId,
      });
      throw error;
    }
  }

  async snapshotForRole(
    hostAccessId: number,
    hostId: number,
    roleId: number,
    ownerId: string,
  ): Promise<void> {
    const members = await createCurrentRoleRepository().listRoleUserIds(roleId);
    await this.snapshotForAll(
      hostId,
      ownerId,
      members.map((userId) => ({ hostAccessId, userId })),
    );
  }

  /** Reads the host once and writes a copy for every recipient. */
  private async snapshotForAll(
    hostId: number,
    ownerId: string,
    recipients: Array<{ hostAccessId: number; userId: string }>,
  ): Promise<void> {
    const others = recipients.filter(({ userId }) => userId !== ownerId);
    if (others.length === 0) return;

    const skipped = (error: unknown, details: Record<string, unknown>) =>
      databaseLogger.warn("Could not copy a shared host's logins", {
        operation: "shared_host_secrets_snapshot_all",
        hostId,
        ...details,
        error: getErrorMessage(error),
      });
    let snapshots: ProtocolSnapshot[];
    try {
      snapshots = await this.readLogins(hostId, ownerId);
    } catch (error) {
      skipped(error, { recipients: others.length });
      return;
    }
    for (const { hostAccessId, userId } of others) {
      try {
        await this.writeSnapshots(hostAccessId, userId, snapshots);
      } catch (error) {
        skipped(error, { hostAccessId, targetUserId: userId });
      }
    }
  }

  private async readLogins(
    hostId: number,
    ownerId: string,
  ): Promise<ProtocolSnapshot[]> {
    DataCrypto.validateUserAccess(ownerId);
    const host = await createCurrentHostResolutionRepository().findHostById(
      hostId,
      ownerId,
    );
    if (!host) throw new Error(`Host ${hostId} not found`);
    return this.collectProtocolSnapshots(host, ownerId);
  }

  private async writeSnapshots(
    hostAccessId: number,
    targetUserId: string,
    snapshots: ProtocolSnapshot[],
  ): Promise<void> {
    const targetDEK = DataCrypto.validateUserAccess(targetUserId);
    const repository = createCurrentSharedHostSecretsRepository();
    for (const { protocol, data, ...source } of snapshots) {
      const recordId = snapshotRecordId(hostAccessId, targetUserId, protocol);
      const encrypt = (value: string | undefined, fieldName: string) =>
        value
          ? FieldCrypto.encryptField(value, targetDEK, recordId, fieldName)
          : null;

      await repository.upsert({
        hostAccessId,
        targetUserId,
        protocol,
        ...source,
        encryptedUsername: encrypt(data.username, "username"),
        encryptedAuthType: data.authType,
        encryptedPassword: encrypt(data.password, "password"),
        encryptedKey: encrypt(data.key, "key"),
        encryptedKeyPassword: encrypt(data.keyPassword, "key_password"),
        encryptedKeyType: data.keyType || null,
        encryptedDomain: encrypt(data.domain, "domain"),
        encryptedFields: encrypt(
          data.fields ? JSON.stringify(data.fields) : "",
          "fields",
        ),
      });
    }
    await repository.deleteForHostAccessAndTarget(
      hostAccessId,
      targetUserId,
      snapshots.map((snapshot) => snapshot.protocol),
    );
  }

  /** False when a copy could not be made, so the next sign in tries again. */
  async snapshotForRoleMember(
    roleId: number,
    targetUserId: string,
  ): Promise<boolean> {
    const hostsSharedWithRole =
      await createCurrentRbacAccessRepository().listRoleHostAccessCredentialSources(
        roleId,
      );

    let complete = true;
    for (const sharedHost of hostsSharedWithRole) {
      try {
        await this.snapshotForUser(
          sharedHost.hostAccessId,
          sharedHost.hostId,
          targetUserId,
          sharedHost.hostOwnerId,
        );
      } catch (error) {
        complete = false;
        databaseLogger.error(
          "Failed to snapshot shared host secrets for role member",
          error,
          {
            operation: "shared_host_secrets_snapshot_role_member",
            roleId,
            targetUserId,
            hostId: sharedHost.hostId,
          },
        );
      }
    }
    return complete;
  }

  // Re-snapshot every active grant on a host. Called after the owner (or an
  // editor) changes the host so recipients keep working secrets.
  async resyncHost(hostId: number): Promise<void> {
    const hostResolutionRepository = createCurrentHostResolutionRepository();
    const ownerId = await hostResolutionRepository.findHostOwnerId(hostId);
    if (!ownerId) return;

    const grants =
      await createCurrentRbacAccessRepository().listActiveHostAccessGrants(
        hostId,
      );
    if (grants.length === 0) return;

    const recipients: Array<{ hostAccessId: number; userId: string }> = [];
    for (const { id: hostAccessId, userId, roleId } of grants) {
      const userIds = userId
        ? [userId]
        : roleId
          ? await createCurrentRoleRepository().listRoleUserIds(roleId)
          : [];
      for (const target of userIds) {
        recipients.push({ hostAccessId, userId: target });
      }
    }
    await this.snapshotForAll(hostId, ownerId, recipients);
  }

  // Re-snapshot every shared host that references a credential after the
  // owner edits that credential.
  async resyncHostsForCredential(
    credentialId: number,
    ownerId: string,
  ): Promise<void> {
    try {
      const hostIds =
        await createCurrentSharedHostSecretsRepository().findHostIdsReferencingCredential(
          ownerId,
          credentialId,
        );

      for (const hostId of hostIds) {
        await this.resyncHost(hostId);
      }
    } catch (error) {
      databaseLogger.error(
        "Failed to resync shared host secrets for credential",
        error,
        {
          operation: "shared_host_secrets_resync_credential",
          credentialId,
        },
      );
    }
  }

  async getSecretForUser(
    hostId: number,
    userId: string,
    protocol: ShareProtocol,
  ): Promise<SharedSecretData | null> {
    try {
      const userDEK = DataCrypto.validateUserAccess(userId);

      const secret =
        await createCurrentSharedHostSecretsRepository().findForHostUserProtocol(
          hostId,
          userId,
          protocol,
        );

      if (!secret) return null;

      return this.decryptSnapshot(secret, userDEK);
    } catch (error) {
      databaseLogger.error("Failed to get shared host secret", error, {
        operation: "shared_host_secrets_get",
        hostId,
        userId,
        protocol,
      });
      throw error;
    }
  }

  /**
   * The recipient's logins for one protocol, by host. A copy that can't be
   * read is left out.
   */
  async listSecretsForUser(
    userId: string,
    protocol: ShareProtocol,
  ): Promise<Map<number, SharedSecretData>> {
    const result = new Map<number, SharedSecretData>();
    const userDEK = DataCrypto.getUserDataKey(userId);
    if (!userDEK) return result;
    const secrets =
      await createCurrentSharedHostSecretsRepository().listForUserProtocol(
        userId,
        protocol,
      );
    for (const [hostId, secret] of secrets) {
      try {
        result.set(hostId, this.decryptSnapshot(secret, userDEK));
      } catch (error) {
        databaseLogger.error("Failed to get shared host secret", error, {
          operation: "shared_host_secrets_list",
          hostId,
          userId,
          protocol,
        });
      }
    }
    return result;
  }

  async deleteForUser(userId: string): Promise<void> {
    try {
      await createCurrentSharedHostSecretsRepository().deleteByTargetUserId(
        userId,
      );
    } catch (error) {
      databaseLogger.error(
        "Failed to delete shared host secrets for user",
        error,
        {
          operation: "shared_host_secrets_delete_user",
          userId,
        },
      );
    }
  }

  async deleteForCredential(credentialId: number): Promise<void> {
    try {
      await createCurrentSharedHostSecretsRepository().deleteByOriginalCredentialId(
        credentialId,
      );
    } catch (error) {
      databaseLogger.error(
        "Failed to delete shared host secrets for credential",
        error,
        {
          operation: "shared_host_secrets_delete_credential",
          credentialId,
        },
      );
    }
  }

  private async collectProtocolSnapshots(
    host: HostResolutionHostRecord,
    ownerId: string,
  ): Promise<ProtocolSnapshot[]> {
    const ssh = await sshSnapshot(host, ownerId);
    const snapshots: ProtocolSnapshot[] = ssh ? [ssh] : [];

    for (const login of await listProtocolLogins(host.id, ownerId)) {
      const fields = { ...login.fields, ...login.secretFields };
      const hasFields = Object.keys(fields).length > 0;
      if (login.authType === "credential" && login.credentialId) {
        const credential = await findUsableCredential(
          login.credentialId,
          ownerId,
        );
        if (credential) {
          snapshots.push({
            protocol: login.protocol,
            sourceType: "credential",
            originalCredentialId: login.credentialId,
            data: {
              username: credential.username || undefined,
              authType: "credential",
              password: credential.password || undefined,
              fields: hasFields ? fields : undefined,
            },
          });
        }
      } else if (
        login.authType === "direct" &&
        (login.username || login.password || hasFields)
      ) {
        snapshots.push({
          protocol: login.protocol,
          sourceType: "inline",
          originalCredentialId: null,
          data: {
            username: login.username || undefined,
            authType: "direct",
            password: login.password || undefined,
            fields: hasFields ? fields : undefined,
          },
        });
      }
    }

    return snapshots;
  }

  private decryptSnapshot(
    secret: SharedHostSecretRecord,
    userDEK: Buffer,
  ): SharedSecretData {
    const recordId = snapshotRecordId(
      secret.hostAccessId,
      secret.targetUserId,
      secret.protocol as ShareProtocol,
    );
    const decrypt = (value: string | null, fieldName: string) =>
      value
        ? FieldCrypto.decryptField(value, userDEK, recordId, fieldName)
        : undefined;

    const domain = decrypt(secret.encryptedDomain, "domain");
    return {
      username: decrypt(secret.encryptedUsername, "username"),
      authType: secret.encryptedAuthType || "password",
      password: decrypt(secret.encryptedPassword, "password"),
      key: decrypt(secret.encryptedKey, "key"),
      keyPassword: decrypt(secret.encryptedKeyPassword, "key_password"),
      keyType: secret.encryptedKeyType || undefined,
      domain,
      fields: parseFields(decrypt(secret.encryptedFields, "fields"), domain),
    };
  }
}

export { SharedHostSecretsManager };
