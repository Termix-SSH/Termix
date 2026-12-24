/** Opens a user's data key at sign in and moves older wraps to the current one. */
import { getErrorMessage } from "../utils/error-message.js";
import { UserKeyManager } from "../crypto/user-keys.js";
import { migratePasswordUserAtLogin } from "../crypto/migration/dek-migration.js";
import { SystemCrypto } from "../crypto/system-crypto.js";
import { DataCrypto } from "../crypto/data-crypto.js";
import { databaseLogger } from "../logging/logger.js";
import type { DeviceType } from "./user-agent-parser.js";
import { getCurrentSettingValue } from "../database/repositories/factory.js";
import { SessionRecords } from "./session-records.js";

export class UserUnlock extends SessionRecords {
  protected readonly systemCrypto = SystemCrypto.getInstance();
  protected readonly userKeys = UserKeyManager.getInstance();

  async registerUser(userId: string, _password?: string): Promise<void> {
    if (!this.userKeys.hasUserDEK(userId)) {
      await this.userKeys.createUserDEK(userId);
    }
  }

  async registerExternalUser(
    userId: string,
    _sessionDurationMs?: number,
  ): Promise<void> {
    if (!this.userKeys.hasUserDEK(userId)) {
      await this.userKeys.createUserDEK(userId);
    }
  }

  protected async ensureUserDEK(userId: string): Promise<boolean> {
    if (this.userKeys.tryGetUserDEK(userId)) {
      await this.resealOnUnlock();
      await this.performLazyEncryptionMigration(userId);
      return true;
    }
    return false;
  }

  async authenticateExternalUser(
    userId: string,
    _deviceType?: DeviceType,
  ): Promise<boolean> {
    if (!this.userKeys.hasUserDEK(userId)) {
      await this.userKeys.createUserDEK(userId);
    }
    return this.ensureUserDEK(userId);
  }

  async authenticateUser(
    userId: string,
    password: string,
    _deviceType?: DeviceType,
  ): Promise<boolean> {
    // Password-wrapped legacy DEKs can only be recovered while the password
    // is in hand, so login is where those users migrate to the v3 wrap.
    const migrated = await migratePasswordUserAtLogin(userId, password);

    if (!migrated && !this.userKeys.hasUserDEK(userId)) {
      const raw = getCurrentSettingValue(`user_encrypted_dek_${userId}`);
      if (raw) {
        // A legacy wrap exists but the password could not unwrap it.
        return false;
      }
      await this.userKeys.createUserDEK(userId);
    }

    return this.ensureUserDEK(userId);
  }

  /**
   * Opens the user's data key with the server-held wrapping, for a sign-in
   * that carries no password (a passkey, trusted proxy login).
   */
  async unlockWithSystemKey(
    userId: string,
    _deviceType?: DeviceType,
  ): Promise<boolean> {
    return this.ensureUserDEK(userId);
  }

  /** A key that only opened now may still have rows on a temporary id. */
  protected async resealOnUnlock(): Promise<void> {
    try {
      const { runFieldResealMigration } =
        await import("../upgrade/field-reseal-migration.js");
      await runFieldResealMigration();
    } catch (error) {
      databaseLogger.error("Moving saved secrets failed", error, {
        operation: "field_reseal_failed",
      });
    }
  }

  protected async performLazyEncryptionMigration(
    userId: string,
  ): Promise<void> {
    try {
      const userDataKey = this.getUserDataKey(userId);
      if (!userDataKey) {
        databaseLogger.warn(
          "Cannot perform lazy encryption migration - user data key not available",
          {
            operation: "lazy_encryption_migration_no_key",
            userId,
          },
        );
        return;
      }

      await DataCrypto.migrateCurrentUserSensitiveFields(userId, userDataKey);
    } catch (error) {
      databaseLogger.error("Lazy encryption migration failed", error, {
        operation: "lazy_encryption_migration_error",
        userId,
        error: getErrorMessage(error),
      });
    }
  }

  getUserDataKey(userId: string): Buffer | null {
    return this.userKeys.tryGetUserDEK(userId);
  }

  isUserUnlocked(userId: string): boolean {
    return this.userKeys.tryGetUserDEK(userId) !== null;
  }

  async changeUserPassword(
    userId: string,
    oldPassword: string,
    _newPassword?: string,
  ): Promise<boolean> {
    // The DEK is no longer derived from the password; the old password is
    // only needed when the user still has a legacy password-wrapped key.
    await migratePasswordUserAtLogin(userId, oldPassword);
    return this.userKeys.tryGetUserDEK(userId) !== null;
  }
}
