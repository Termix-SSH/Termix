import crypto from "crypto";
import { promises as fs } from "fs";
import { databaseLogger } from "../logging/logger.js";
import {
  envFileValue,
  restrictEnvFile,
  updateEnvFile,
} from "../utils/env-file.js";

const KEYS_HEADING = "Security Keys (Auto-generated)";

/** A rotation asked for a secret that is set outside .env. */
export class ExternalSecretError extends Error {
  constructor(readonly secretName: string) {
    super(
      `${secretName} is set through the environment or a file. Rotate it there.`,
    );
    this.name = "ExternalSecretError";
  }
}

class SystemCrypto {
  private static instance: SystemCrypto;
  private jwtSecret: string | null = null;
  private databaseKey: Buffer | null = null;
  private encryptionKey: Buffer | null = null;

  private constructor() {}

  private async readExternalSecret(
    name: string,
    minimumLength: number,
  ): Promise<string | null> {
    const direct = process.env[name]?.trim();
    const secretFile = process.env[`${name}_FILE`]?.trim();
    if (direct && direct.length >= minimumLength) {
      if (secretFile) await this.warnIfFileUnused(name, direct, secretFile);
      return direct;
    }
    if (direct) {
      databaseLogger.warn(
        `${name} is set but has fewer than ${minimumLength} characters, so it is not used. Make one with: openssl rand -hex 32`,
        { operation: "secret_too_short" },
      );
    }

    if (!secretFile) return null;
    const value = (await fs.readFile(secretFile, "utf8")).trim();
    if (value.length < minimumLength) {
      throw new Error(`${name}_FILE contains a secret that is too short`);
    }
    return value;
  }

  /** A key saved in .env before NAME_FILE was set goes on being used. */
  private async warnIfFileUnused(
    name: string,
    used: string,
    secretFile: string,
  ): Promise<void> {
    const fromFile = await fs.readFile(secretFile, "utf8").catch(() => null);
    if (fromFile?.trim() === used) return;
    databaseLogger.warn(
      `${name}_FILE is not used, since ${name} is also set in DATA_DIR/.env or the environment to another value`,
      { operation: "secret_file_unused" },
    );
  }

  private parseHexKey(name: string, value: string): Buffer {
    if (!/^[0-9a-f]{64}$/i.test(value)) {
      throw new Error(`${name} must contain exactly 64 hexadecimal characters`);
    }
    return Buffer.from(value, "hex");
  }

  static getInstance(): SystemCrypto {
    if (!this.instance) {
      this.instance = new SystemCrypto();
    }
    return this.instance;
  }

  /** A 64 character secret from outside or .env, or a new one kept in .env. */
  private async loadSecret(name: string): Promise<string> {
    try {
      const external = await this.readExternalSecret(name, 64);
      if (external) return external;

      const saved = envFileValue(name);
      if (saved && saved.length >= 64) {
        restrictEnvFile();
        process.env[name] = saved;
        return saved;
      }

      if (process.env.TERMIX_REQUIRE_EXTERNAL_SECRETS === "true") {
        throw new Error(
          `${name} must be supplied through ${name} or ${name}_FILE when TERMIX_REQUIRE_EXTERNAL_SECRETS=true`,
        );
      }
      if (saved) {
        databaseLogger.warn(`${name} in .env is too short, making a new one`, {
          operation: "secret_too_short",
        });
      }
      const made = crypto.randomBytes(32).toString("hex");
      this.save({ [name]: made });
      databaseLogger.success(`Made a new ${name} and saved it to .env`, {
        operation: "secret_generated",
      });
      return made;
    } catch (error) {
      databaseLogger.error(`Failed to load ${name}`, error, {
        operation: "secret_load_failed",
      });
      throw new Error(`${name} could not be loaded`, { cause: error });
    }
  }

  async getJWTSecret(): Promise<string> {
    this.jwtSecret ??= await this.loadSecret("JWT_SECRET");
    return this.jwtSecret;
  }

  async getDatabaseKey(): Promise<Buffer> {
    this.databaseKey ??= this.parseHexKey(
      "DATABASE_KEY",
      await this.loadSecret("DATABASE_KEY"),
    );
    return this.databaseKey;
  }

  async getEncryptionKey(): Promise<Buffer> {
    if (this.encryptionKey) return this.encryptionKey;
    const key = this.parseHexKey(
      "ENCRYPTION_KEY",
      await this.loadSecret("ENCRYPTION_KEY"),
    );
    const previous = await this.getPreviousKeys("ENCRYPTION_KEY");
    // In .env it means a rotation was cut off before it wrote the new key, so
    // everything still opens with this one.
    if (
      previous.some((old) => old.equals(key)) &&
      (await this.isExternalSecret("ENCRYPTION_KEY"))
    ) {
      throw new Error(
        "ENCRYPTION_KEY is one of the keys in ENCRYPTION_KEY_PREVIOUS. An environment variable may still hold the old key after a rotation: set it to the new key or remove it",
      );
    }
    this.encryptionKey = key;
    return key;
  }

  /** Whether name comes from the environment or a _FILE secret, not .env. */
  async isExternalSecret(name: string): Promise<boolean> {
    if (process.env[`${name}_FILE`]?.trim()) return true;
    const direct = process.env[name]?.trim();
    if (!direct) return false;
    // The starter loads .env into process.env, over a variable set outside.
    return envFileValue(name) !== direct;
  }

  /**
   * Keys a rotation replaced, newest first. Set as NAME_PREVIOUS (comma
   * separated hex), NAME_PREVIOUS_FILE or a NAME_PREVIOUS line in .env.
   */
  async getPreviousKeys(name: string): Promise<Buffer[]> {
    const values: string[] = [];
    const direct = process.env[`${name}_PREVIOUS`]?.trim();
    if (direct) values.push(direct);
    const file = process.env[`${name}_PREVIOUS_FILE`]?.trim();
    if (file) values.push((await fs.readFile(file, "utf8")).trim());
    if (!direct) {
      const saved = envFileValue(`${name}_PREVIOUS`);
      if (saved) values.push(saved);
    }
    const keys: Buffer[] = [];
    for (const part of values.join(",").split(",")) {
      const hex = part.trim();
      if (!hex) continue;
      keys.push(this.parseHexKey(`${name}_PREVIOUS`, hex));
    }
    return keys;
  }

  /**
   * Replaces the JWT secret kept in .env. Every token signed with the old one
   * stops verifying. Refused when the secret comes from outside.
   */
  async rotateJWTSecret(): Promise<void> {
    if (await this.isExternalSecret("JWT_SECRET")) {
      throw new ExternalSecretError("JWT_SECRET");
    }
    const next = crypto.randomBytes(32).toString("hex");
    this.save({ JWT_SECRET: next });
    this.jwtSecret = next;
  }

  /**
   * Replaces the encryption key kept in .env and keeps the old one as
   * ENCRYPTION_KEY_PREVIOUS, so data sealed with it still opens until the
   * re-encryption pass has moved everything to the new key.
   */
  async rotateEncryptionKey(): Promise<Buffer> {
    if (await this.isExternalSecret("ENCRYPTION_KEY")) {
      throw new ExternalSecretError("ENCRYPTION_KEY");
    }
    const current = await this.getEncryptionKey();
    const previous = (await this.getPreviousKeys("ENCRYPTION_KEY")).map((key) =>
      key.toString("hex"),
    );
    const next = crypto.randomBytes(32);
    this.save({
      ENCRYPTION_KEY_PREVIOUS: [current.toString("hex"), ...previous].join(","),
      ENCRYPTION_KEY: next.toString("hex"),
    });
    this.encryptionKey = next;
    return next;
  }

  /** Drops ENCRYPTION_KEY_PREVIOUS from .env once nothing needs it. */
  async forgetPreviousEncryptionKeys(): Promise<void> {
    if (envFileValue("ENCRYPTION_KEY_PREVIOUS") === null) return;
    this.save({ ENCRYPTION_KEY_PREVIOUS: "" });
  }

  /** Test seam. */
  resetForTests(): void {
    this.jwtSecret = null;
    this.databaseKey = null;
    this.encryptionKey = null;
  }

  private save(values: Record<string, string>): void {
    try {
      updateEnvFile(values, KEYS_HEADING);
      Object.assign(process.env, values);
    } catch (error) {
      databaseLogger.error("Failed to save keys to the .env file", error, {
        operation: "env_file_update_failed",
        keys: Object.keys(values),
      });
      throw error;
    }
  }
}

export { SystemCrypto };
