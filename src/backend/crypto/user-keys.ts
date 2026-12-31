import crypto from "crypto";
import { SystemCrypto } from "./system-crypto.js";
import {
  createCurrentSettingsRepository,
  getCurrentSettingValue,
} from "../database/repositories/current-settings.js";
import { authLogger } from "../logging/logger.js";
import { ExpiringMap } from "../utils/expiring-map.js";

const DEK_LENGTH = 32;
const WRAP_VERSION = 3;
const WRAP_ALGORITHM = "aes-256-gcm";
const WRAP_INFO_PREFIX = "termix:dek-wrap:v3:";
const CACHE_TTL_MS = 15 * 60 * 1000;

type UserKeyUnavailableReason = "pending_migration" | "missing";

export class UserKeyUnavailableError extends Error {
  constructor(
    readonly userId: string,
    readonly reason: UserKeyUnavailableReason,
  ) {
    super(
      reason === "pending_migration"
        ? `User ${userId} data stays locked until their next login migrates their encryption key`
        : `User ${userId} has no data encryption key`,
    );
    this.name = "UserKeyUnavailableError";
  }
}

interface WrappedDek {
  v: number;
  alg: string;
  iv: string;
  ct: string;
  tag: string;
  createdAt: string;
}

const USER_DEK_PREFIX = "user_dek_v3_";

export function userDekSettingsKey(userId: string): string {
  return `${USER_DEK_PREFIX}${userId}`;
}

const LEGACY_WRAP_KEY_PREFIXES = [
  "user_encrypted_dek_",
  "user_kek_salt_",
] as const;

export class UserKeyManager {
  private static instance: UserKeyManager | null = null;

  private masterKey: Buffer | null = null;
  /** Keys a rotation replaced, so wraps made with them still open. */
  private previousKeys: Buffer[] = [];
  private cache = new ExpiringMap<Buffer>(CACHE_TTL_MS);

  static getInstance(): UserKeyManager {
    if (!UserKeyManager.instance) {
      UserKeyManager.instance = new UserKeyManager();
    }
    return UserKeyManager.instance;
  }

  async initialize(masterKey?: Buffer): Promise<void> {
    const system = SystemCrypto.getInstance();
    this.masterKey = masterKey ?? (await system.getEncryptionKey());
    this.previousKeys = masterKey
      ? []
      : await system.getPreviousKeys("ENCRYPTION_KEY");
    this.cache.clear();
  }

  getUserDEK(userId: string): Buffer {
    const cached = this.cache.get(userId);
    if (cached) return cached;

    const raw = getCurrentSettingValue(userDekSettingsKey(userId));
    if (!raw) {
      throw new UserKeyUnavailableError(
        userId,
        this.hasLegacyWrap(userId) ? "pending_migration" : "missing",
      );
    }

    const dek = this.unwrap(userId, raw);
    this.cacheDek(userId, dek);
    return dek;
  }

  tryGetUserDEK(userId: string): Buffer | null {
    try {
      return this.getUserDEK(userId);
    } catch (error) {
      if (error instanceof UserKeyUnavailableError) {
        return null;
      }
      throw error;
    }
  }

  hasUserDEK(userId: string): boolean {
    if (this.cache.get(userId)) return true;
    return getCurrentSettingValue(userDekSettingsKey(userId)) !== null;
  }

  /** Which of these users have a data key, in one query. */
  async usersWithDEK(userIds: string[]): Promise<Set<string>> {
    const keys = await createCurrentSettingsRepository().existing(
      userIds.map(userDekSettingsKey),
    );
    return new Set(userIds.filter((id) => keys.has(userDekSettingsKey(id))));
  }

  async createUserDEK(userId: string): Promise<Buffer> {
    if (this.hasUserDEK(userId)) {
      throw new Error(`User ${userId} already has a data encryption key`);
    }

    const dek = crypto.randomBytes(DEK_LENGTH);
    await this.persistDEK(userId, dek);
    return dek;
  }

  async persistDEK(userId: string, dek: Buffer): Promise<void> {
    if (dek.length !== DEK_LENGTH) {
      throw new Error(`DEK must be ${DEK_LENGTH} bytes`);
    }

    const wrapped = this.wrap(userId, dek);
    await createCurrentSettingsRepository().upsert(
      userDekSettingsKey(userId),
      JSON.stringify(wrapped),
    );
    this.cacheDek(userId, dek);
  }

  async rotateUserDEK(userId: string): Promise<Buffer> {
    const dek = crypto.randomBytes(DEK_LENGTH);
    await this.persistDEK(userId, dek);
    authLogger.warn(`Replaced data encryption key for user ${userId}`, {
      operation: "user_dek_rotated",
      userId,
    });
    return dek;
  }

  invalidate(userId: string): void {
    this.cache.delete(userId);
  }

  clearCache(): void {
    this.cache.clear();
  }

  private hasLegacyWrap(userId: string): boolean {
    return LEGACY_WRAP_KEY_PREFIXES.some(
      (prefix) => getCurrentSettingValue(`${prefix}${userId}`) !== null,
    );
  }

  private cacheDek(userId: string, dek: Buffer): void {
    this.cache.set(userId, dek);
  }

  /**
   * Re-wraps every stored DEK with the current master key. Returns how many
   * were moved off an older key.
   */
  async rewrapAll(): Promise<{ moved: number; failed: number }> {
    const rows = await createCurrentSettingsRepository().listAll();
    let moved = 0;
    let failed = 0;
    for (const row of rows) {
      if (!row.key.startsWith(USER_DEK_PREFIX)) continue;
      const userId = row.key.slice(USER_DEK_PREFIX.length);
      if (this.unwrapsWithCurrent(userId, row.value)) continue;
      let dek: Buffer;
      try {
        dek = this.unwrap(userId, row.value);
      } catch {
        // Opens with no known key. The others still have to move.
        failed++;
        continue;
      }
      await this.persistDEK(userId, dek);
      moved++;
    }
    return { moved, failed };
  }

  private unwrapsWithCurrent(userId: string, raw: string): boolean {
    try {
      this.unwrapWith(userId, raw, this.deriveWrapKey(userId));
      return true;
    } catch {
      return false;
    }
  }

  private deriveWrapKey(userId: string, masterKey?: Buffer): Buffer {
    const key = masterKey ?? this.masterKey;
    if (!key) {
      throw new Error("UserKeyManager is not initialized");
    }

    return Buffer.from(
      crypto.hkdfSync(
        "sha256",
        key,
        Buffer.alloc(0),
        `${WRAP_INFO_PREFIX}${userId}`,
        DEK_LENGTH,
      ),
    );
  }

  private wrap(userId: string, dek: Buffer): WrappedDek {
    const wrapKey = this.deriveWrapKey(userId);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(WRAP_ALGORITHM, wrapKey, iv);
    cipher.setAAD(Buffer.from(userId, "utf8"));
    const ct = Buffer.concat([cipher.update(dek), cipher.final()]);

    return {
      v: WRAP_VERSION,
      alg: WRAP_ALGORITHM,
      iv: iv.toString("base64"),
      ct: ct.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      createdAt: new Date().toISOString(),
    };
  }

  private unwrap(userId: string, raw: string): Buffer {
    let wrapped: WrappedDek;
    try {
      wrapped = JSON.parse(raw) as WrappedDek;
    } catch {
      throw new Error(`Stored key wrap for user ${userId} is not valid JSON`);
    }

    if (wrapped.v !== WRAP_VERSION || wrapped.alg !== WRAP_ALGORITHM) {
      throw new Error(
        `Unsupported key wrap (v=${wrapped.v}, alg=${wrapped.alg}) for user ${userId}`,
      );
    }

    try {
      return this.unwrapWith(userId, raw, this.deriveWrapKey(userId));
    } catch (error) {
      for (const previous of this.previousKeys) {
        try {
          return this.unwrapWith(
            userId,
            raw,
            this.deriveWrapKey(userId, previous),
          );
        } catch {
          // try the next one
        }
      }
      throw error;
    }
  }

  private unwrapWith(userId: string, raw: string, wrapKey: Buffer): Buffer {
    const wrapped = JSON.parse(raw) as WrappedDek;
    const decipher = crypto.createDecipheriv(
      WRAP_ALGORITHM,
      wrapKey,
      Buffer.from(wrapped.iv, "base64"),
      { authTagLength: 16 },
    );
    decipher.setAAD(Buffer.from(userId, "utf8"));
    decipher.setAuthTag(Buffer.from(wrapped.tag, "base64"));

    return Buffer.concat([
      decipher.update(Buffer.from(wrapped.ct, "base64")),
      decipher.final(),
    ]);
  }
}
