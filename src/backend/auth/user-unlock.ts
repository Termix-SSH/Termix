/** Opens a user's data key at sign in and moves older wraps to the current one. */
import { UserKeyManager } from "../crypto/user-keys.js";
import { migratePasswordUserAtLogin } from "../crypto/migration/dek-migration.js";
import { SystemCrypto } from "../crypto/system-crypto.js";
import { sealOldFields } from "../crypto/seal-old-fields.js";
import { resolveDatabaseDialect } from "../database/db/dialect.js";
import { databaseLogger } from "../logging/logger.js";
import type { DeviceType } from "./user-agent-parser.js";
import { getCurrentSettingValue } from "../database/repositories/factory.js";
import { SessionRecords } from "./session-records.js";

export class UserUnlock extends SessionRecords {
  protected readonly systemCrypto = SystemCrypto.getInstance();
  protected readonly userKeys = UserKeyManager.getInstance();
  /** Users whose rows were looked over since the start. */
  private readonly sealed = new Set<string>();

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
    const key = this.userKeys.tryGetUserDEK(userId);
    if (!key) return false;
    await this.resealOnUnlock();
    this.sealOldFieldsOnce(userId, key);
    return true;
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

  /** Only an old SQLite database can hold plaintext, so one look is enough. */
  protected sealOldFieldsOnce(userId: string, key: Buffer): void {
    if (resolveDatabaseDialect() !== "sqlite" || this.sealed.has(userId)) {
      return;
    }
    try {
      sealOldFields(userId, key);
      this.sealed.add(userId);
    } catch (error) {
      databaseLogger.error("Could not seal old saved secrets", error, {
        operation: "seal_old_fields_failed",
        userId,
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
