import { getErrorMessage } from "../utils/error-message.js";
import { DataCrypto } from "../crypto/data-crypto.js";
import { FieldCrypto } from "../crypto/field-crypto.js";
import { sharedCredentialSecretRecordId } from "../crypto/sealed-record-ids.js";
import { databaseLogger } from "../logging/logger.js";
import {
  createCurrentCredentialAccessRepository,
  createCurrentHostResolutionRepository,
  createCurrentRoleRepository,
  createCurrentSharedCredentialSecretsRepository,
} from "../database/repositories/factory.js";
import type { SharedCredentialSecretRecord } from "../database/repositories/shared-credential-secrets-repository.js";
import type { HostResolutionCredentialRecord } from "../database/repositories/host-resolution-repository.js";

/**
 * Keeps recipients' re-encrypted copies of shared credentials in step with
 * the owner's row. Mirrors SharedHostSecretsManager: snapshots are taken when
 * a share is created, when someone joins a role that holds one, on login as a
 * backstop, and rebuilt whenever the owner edits the credential.
 */
const recordId = sharedCredentialSecretRecordId;

interface SharedCredentialData {
  username?: string;
  authType: string;
  password?: string;
  privateKey?: string;
  keyPassword?: string;
  keyType?: string;
  publicKey?: string;
  certPublicKey?: string;
}

class SharedCredentialSecretsManager {
  private static instance: SharedCredentialSecretsManager;

  static getInstance(): SharedCredentialSecretsManager {
    if (!this.instance) this.instance = new SharedCredentialSecretsManager();
    return this.instance;
  }

  async snapshotForUser(
    accessId: number,
    credentialId: number,
    targetUserId: string,
    ownerId: string,
  ): Promise<void> {
    if (targetUserId === ownerId) return;
    DataCrypto.validateUserAccess(targetUserId);
    await this.write(
      accessId,
      targetUserId,
      await this.read(credentialId, ownerId),
    );
  }

  private async read(
    credentialId: number,
    ownerId: string,
  ): Promise<HostResolutionCredentialRecord> {
    DataCrypto.validateUserAccess(ownerId);
    const credential =
      await createCurrentHostResolutionRepository().findCredentialByIdForUser(
        credentialId,
        ownerId,
      );
    if (!credential) throw new Error(`Credential ${credentialId} not found`);
    return credential;
  }

  private async write(
    accessId: number,
    targetUserId: string,
    credential: HostResolutionCredentialRecord,
  ): Promise<void> {
    const targetDEK = DataCrypto.validateUserAccess(targetUserId);
    const id = recordId(accessId, targetUserId);
    const encrypt = (value: string | null | undefined, field: string) =>
      value ? FieldCrypto.encryptField(value, targetDEK, id, field) : null;

    await createCurrentSharedCredentialSecretsRepository().upsert({
      credentialAccessId: accessId,
      targetUserId,
      credentialId: credential.id,
      encryptedUsername: encrypt(credential.username, "username"),
      authType: credential.authType,
      encryptedPassword: encrypt(credential.password, "password"),
      encryptedKey: encrypt(credential.privateKey || credential.key, "key"),
      encryptedKeyPassword: encrypt(credential.keyPassword, "key_password"),
      keyType: credential.keyType ?? null,
      publicKey: credential.publicKey ?? null,
      certPublicKey: credential.certPublicKey ?? null,
    });
  }

  /** Reads the credential once and writes a copy for every recipient. */
  private async snapshotForAll(
    credentialId: number,
    ownerId: string,
    recipients: Array<{ accessId: number; userId: string }>,
  ): Promise<void> {
    const others = recipients.filter(({ userId }) => userId !== ownerId);
    if (others.length === 0) return;

    const skipped = (error: unknown, details: Record<string, unknown>) =>
      databaseLogger.warn("Could not copy a shared credential", {
        operation: "shared_credential_snapshot_all",
        credentialId,
        ...details,
        error: getErrorMessage(error),
      });
    let credential: HostResolutionCredentialRecord;
    try {
      credential = await this.read(credentialId, ownerId);
    } catch (error) {
      skipped(error, { recipients: others.length });
      return;
    }
    for (const { accessId, userId } of others) {
      try {
        await this.write(accessId, userId, credential);
      } catch (error) {
        skipped(error, { accessId, targetUserId: userId });
      }
    }
  }

  async snapshotForRole(
    accessId: number,
    credentialId: number,
    roleId: number,
    ownerId: string,
  ): Promise<void> {
    const members = await createCurrentRoleRepository().listRoleUserIds(roleId);
    await this.snapshotForAll(
      credentialId,
      ownerId,
      members.map((userId) => ({ accessId, userId })),
    );
  }

  /**
   * A user just joined a role: give them every credential the role holds.
   * False when a copy could not be made, so the next sign in tries again.
   */
  async snapshotForRoleMember(
    roleId: number,
    targetUserId: string,
  ): Promise<boolean> {
    const grants =
      await createCurrentCredentialAccessRepository().listRoleGrants(roleId);
    let complete = true;
    for (const grant of grants) {
      try {
        await this.snapshotForUser(
          grant.accessId,
          grant.credentialId,
          targetUserId,
          grant.ownerId,
        );
      } catch (error) {
        complete = false;
        databaseLogger.warn(
          "Failed to snapshot shared credential for new role member",
          {
            operation: "shared_credential_snapshot_new_member",
            accessId: grant.accessId,
            targetUserId,
            error,
          },
        );
      }
    }
    return complete;
  }

  /** The owner changed the credential: rebuild every recipient's copy. */
  async resyncCredential(credentialId: number, ownerId: string): Promise<void> {
    const recipients: Array<{ accessId: number; userId: string }> = [];
    const grants =
      await createCurrentCredentialAccessRepository().listActiveGrants(
        credentialId,
      );
    for (const { id: accessId, userId, roleId } of grants) {
      const userIds = userId
        ? [userId]
        : roleId
          ? await createCurrentRoleRepository().listRoleUserIds(roleId)
          : [];
      for (const target of userIds) {
        recipients.push({ accessId, userId: target });
      }
    }
    await this.snapshotForAll(credentialId, ownerId, recipients);
  }

  /** The recipient's decrypted copy, if any. */
  async getSecretForUser(
    credentialId: number,
    userId: string,
  ): Promise<SharedCredentialData | null> {
    const secret =
      await createCurrentSharedCredentialSecretsRepository().findForCredentialUser(
        credentialId,
        userId,
      );
    const userDEK = DataCrypto.getUserDataKey(userId);
    return secret && userDEK ? decryptCopy(secret, userDEK) : null;
  }

  /** All of a recipient's decrypted copies. One that can't be read is left out. */
  async listSecretsForUser(
    userId: string,
  ): Promise<Map<number, SharedCredentialData>> {
    const copies = new Map<number, SharedCredentialData>();
    const userDEK = DataCrypto.getUserDataKey(userId);
    if (!userDEK) return copies;
    const secrets =
      await createCurrentSharedCredentialSecretsRepository().listForUser(
        userId,
      );
    for (const secret of secrets) {
      if (copies.has(secret.credentialId)) continue;
      try {
        copies.set(secret.credentialId, decryptCopy(secret, userDEK));
      } catch {
        // The caller asks for it by itself then, and logs why it can't.
      }
    }
    return copies;
  }
}

function decryptCopy(
  secret: SharedCredentialSecretRecord,
  userDEK: Buffer,
): SharedCredentialData {
  const id = recordId(secret.credentialAccessId, secret.targetUserId);
  const decrypt = (value: string | null, field: string) =>
    value ? FieldCrypto.decryptField(value, userDEK, id, field) : undefined;
  return {
    username: decrypt(secret.encryptedUsername, "username"),
    authType: secret.authType,
    password: decrypt(secret.encryptedPassword, "password"),
    privateKey: decrypt(secret.encryptedKey, "key"),
    keyPassword: decrypt(secret.encryptedKeyPassword, "key_password"),
    keyType: secret.keyType ?? undefined,
    publicKey: secret.publicKey ?? undefined,
    certPublicKey: secret.certPublicKey ?? undefined,
  };
}

/** Shapes a recipient's snapshot like the owner's decrypted credential row. */
export function snapshotAsCredentialRecord(
  credentialId: number,
  ownerId: string,
  data: SharedCredentialData,
): HostResolutionCredentialRecord {
  return {
    id: credentialId,
    userId: ownerId,
    username: data.username ?? null,
    authType: data.authType,
    password: data.password ?? null,
    key: null,
    privateKey: data.privateKey ?? null,
    keyPassword: data.keyPassword ?? null,
    keyType: data.keyType ?? null,
    publicKey: data.publicKey ?? null,
    certPublicKey: data.certPublicKey ?? null,
  } as unknown as HostResolutionCredentialRecord;
}

export { SharedCredentialSecretsManager };
