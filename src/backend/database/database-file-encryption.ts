import { getErrorMessage } from "../utils/error-message.js";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { databaseLogger } from "../logging/logger.js";
import { renameWithRetry } from "../utils/rename-retry.js";
import { SystemCrypto } from "../crypto/system-crypto.js";
import { TOO_OLD_DATABASE_ERROR } from "./db/upgrade-guard.js";

interface EncryptedFileMetadata {
  iv: string;
  tag: string;
  version: string;
  fingerprint: string;
  algorithm: string;
  keySource?: string;
  dataSize?: number;
}

const ENCRYPT_CHUNK_BYTES = 4 * 1024 * 1024;

class DatabaseFileEncryption {
  private static readonly VERSION = "v2";
  private static readonly ALGORITHM = "aes-256-gcm";
  private static readonly METADATA_FILE_SUFFIX = ".meta";
  private static systemCrypto = SystemCrypto.getInstance();

  static async encryptDatabaseFromBuffer(
    buffer: Buffer,
    targetPath: string,
  ): Promise<string> {
    const tmpPath = `${targetPath}.tmp-${Date.now()}-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
    const metadataPath = `${targetPath}${this.METADATA_FILE_SUFFIX}`;

    try {
      const key = await this.systemCrypto.getDatabaseKey();
      const iv = crypto.randomBytes(16);
      const cipher = crypto.createCipheriv(
        this.ALGORITHM,
        key,
        iv,
      ) as crypto.CipherGCM;
      // This runs on every save, so a big database must not hold up the event
      // loop for the whole encryption.
      const parts: Buffer[] = [];
      for (
        let offset = 0;
        offset < buffer.length;
        offset += ENCRYPT_CHUNK_BYTES
      ) {
        parts.push(
          cipher.update(buffer.subarray(offset, offset + ENCRYPT_CHUNK_BYTES)),
        );
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      parts.push(cipher.final());
      const encrypted = Buffer.concat(parts);
      const tag = cipher.getAuthTag();

      const metadata: EncryptedFileMetadata = {
        iv: iv.toString("hex"),
        tag: tag.toString("hex"),
        version: this.VERSION,
        fingerprint: "termix-v2-systemcrypto",
        algorithm: this.ALGORITHM,
        keySource: "SystemCrypto",
        dataSize: encrypted.length,
      };

      const metadataJson = JSON.stringify(metadata, null, 2);
      const metadataBuffer = Buffer.from(metadataJson, "utf8");
      const metadataLengthBuffer = Buffer.alloc(4);
      metadataLengthBuffer.writeUInt32BE(metadataBuffer.length, 0);

      const finalBuffer = Buffer.concat([
        metadataLengthBuffer,
        metadataBuffer,
        encrypted,
      ]);

      await fs.promises.writeFile(tmpPath, finalBuffer);
      await renameWithRetry(tmpPath, targetPath);

      try {
        if (fs.existsSync(metadataPath)) {
          fs.unlinkSync(metadataPath);
        }
      } catch (cleanupError) {
        databaseLogger.warn("Failed to cleanup old metadata file", {
          operation: "old_meta_cleanup_failed",
          path: metadataPath,
          error: getErrorMessage(cleanupError),
        });
      }

      return targetPath;
    } catch (error) {
      try {
        if (fs.existsSync(tmpPath)) {
          fs.unlinkSync(tmpPath);
        }
      } catch (cleanupError) {
        databaseLogger.warn("Failed to cleanup temporary files", {
          operation: "temp_file_cleanup_failed",
          tmpPath,
          error: getErrorMessage(cleanupError),
        });
      }

      databaseLogger.error("Failed to encrypt database buffer", error, {
        operation: "database_buffer_encryption_failed",
        targetPath,
      });
      throw new Error(
        `Database buffer encryption failed: ${getErrorMessage(error)}`,
        { cause: error },
      );
    }
  }

  static async decryptDatabaseToBuffer(encryptedPath: string): Promise<Buffer> {
    if (!fs.existsSync(encryptedPath)) {
      throw new Error(
        `Encrypted database file does not exist: ${encryptedPath}`,
      );
    }

    let metadata: EncryptedFileMetadata;
    let encryptedData: Buffer;

    const fileBuffer = fs.readFileSync(encryptedPath);

    try {
      const metadataLength = fileBuffer.readUInt32BE(0);
      const metadataEnd = 4 + metadataLength;

      if (
        metadataLength <= 0 ||
        metadataEnd > fileBuffer.length ||
        metadataEnd <= 4
      ) {
        throw new Error("Invalid metadata length in single-file format");
      }

      const metadataJson = fileBuffer.slice(4, metadataEnd).toString("utf8");
      metadata = JSON.parse(metadataJson);
      encryptedData = fileBuffer.slice(metadataEnd);

      if (!metadata.iv || !metadata.tag || !metadata.version) {
        throw new Error("Invalid metadata structure in single-file format");
      }
    } catch (singleFileError) {
      const metadataPath = `${encryptedPath}${this.METADATA_FILE_SUFFIX}`;
      // Versions before 26.10 kept the metadata in a file of its own.
      if (fs.existsSync(metadataPath)) {
        throw new Error(TOO_OLD_DATABASE_ERROR, { cause: singleFileError });
      }
      throw new Error(
        `Could not read database: not a valid encrypted file. Error: ${getErrorMessage(singleFileError)}`,
        { cause: singleFileError },
      );
    }

    if (metadata.version === "v1") throw new Error(TOO_OLD_DATABASE_ERROR);

    try {
      if (
        metadata.dataSize !== undefined &&
        encryptedData.length !== metadata.dataSize
      ) {
        databaseLogger.error(
          "Encrypted file size mismatch - possible corrupted write or mismatched metadata",
          null,
          {
            operation: "database_file_size_mismatch",
            encryptedPath,
            actualSize: encryptedData.length,
            expectedSize: metadata.dataSize,
          },
        );
        throw new Error(
          `Encrypted file size mismatch: expected ${metadata.dataSize} bytes but got ${encryptedData.length} bytes. ` +
            `This indicates corrupted files or interrupted write operation.`,
        );
      }

      if (metadata.version !== this.VERSION) {
        throw new Error(`Unsupported encryption version: ${metadata.version}`);
      }
      if (metadata.algorithm !== this.ALGORITHM) {
        throw new Error(`Unsupported algorithm: ${metadata.algorithm}`);
      }
      const open = (candidate: Buffer): Buffer => {
        const decipher = crypto.createDecipheriv(
          this.ALGORITHM,
          candidate,
          Buffer.from(metadata.iv, "hex"),
          { authTagLength: 16 },
        ) as crypto.DecipherGCM;
        decipher.setAuthTag(Buffer.from(metadata.tag, "hex"));
        return Buffer.concat([
          decipher.update(encryptedData),
          decipher.final(),
        ]);
      };

      try {
        return open(await this.systemCrypto.getDatabaseKey());
      } catch (error) {
        // After a rotation the file may still be sealed with an older key; the
        // next save writes it with the current one.
        for (const previous of await this.systemCrypto.getPreviousKeys(
          "DATABASE_KEY",
        )) {
          try {
            const opened = open(previous);
            databaseLogger.warn(
              "Database file opened with DATABASE_KEY_PREVIOUS; it is saved with the new key next",
              { operation: "decrypt_previous_database_key" },
            );
            return opened;
          } catch {
            // try the next one
          }
        }
        throw error;
      }
    } catch (error) {
      const errorMessage = getErrorMessage(error);
      const isAuthError =
        errorMessage.includes("Unsupported state") ||
        errorMessage.includes("authenticate data") ||
        errorMessage.includes("auth");

      if (isAuthError) {
        const dataDir = process.env.DATA_DIR || "./db/data";
        const envPath = path.join(dataDir, ".env");

        let envFileExists = false;
        let envFileReadable = false;
        try {
          envFileExists = fs.existsSync(envPath);
          if (envFileExists) {
            fs.accessSync(envPath, fs.constants.R_OK);
            envFileReadable = true;
          }
        } catch {
          // expected - env file access check may fail
        }

        databaseLogger.error(
          "Database decryption authentication failed - possible causes: wrong DATABASE_KEY, corrupted files, or interrupted write",
          error,
          {
            operation: "database_buffer_decryption_auth_failed",
            encryptedPath,
            dataDir,
            envPath,
            envFileExists,
            envFileReadable,
            hasEnvKey: !!process.env.DATABASE_KEY,
            envKeyLength: process.env.DATABASE_KEY?.length || 0,
            suggestion:
              "Check if DATABASE_KEY in .env matches the key used for encryption",
          },
        );
        throw new Error(
          `Database decryption authentication failed. This usually means:\n` +
            `1. DATABASE_KEY has changed or is missing from ${dataDir}/.env\n` +
            `2. Encrypted file was corrupted during write (system crash/restart)\n` +
            `\nDebug info:\n` +
            `- DATA_DIR: ${dataDir}\n` +
            `- .env file exists: ${envFileExists}\n` +
            `- .env file readable: ${envFileReadable}\n` +
            `- DATABASE_KEY in environment: ${!!process.env.DATABASE_KEY}\n` +
            `Original error: ${errorMessage}`,
          { cause: error },
        );
      }

      databaseLogger.error("Failed to decrypt database to buffer", error, {
        operation: "database_buffer_decryption_failed",
        encryptedPath,
        errorMessage,
      });
      throw new Error(`Database buffer decryption failed: ${errorMessage}`, {
        cause: error,
      });
    }
  }

  static isEncryptedDatabaseFile(filePath: string): boolean {
    if (!fs.existsSync(filePath)) {
      return false;
    }

    const metadataPath = `${filePath}${this.METADATA_FILE_SUFFIX}`;
    if (fs.existsSync(metadataPath)) {
      try {
        const metadataContent = fs.readFileSync(metadataPath, "utf8");
        const metadata: EncryptedFileMetadata = JSON.parse(metadataContent);
        if (
          metadata.version === this.VERSION &&
          metadata.algorithm === this.ALGORITHM
        ) {
          return true;
        }
      } catch {
        // .meta parse failed, fall through to single-file detection
      }
    }

    try {
      const fileBuffer = fs.readFileSync(filePath);
      if (fileBuffer.length < 4) return false;

      const metadataLength = fileBuffer.readUInt32BE(0);
      const metadataEnd = 4 + metadataLength;

      if (metadataLength <= 0 || metadataEnd > fileBuffer.length) {
        return false;
      }

      const metadataJson = fileBuffer.slice(4, metadataEnd).toString("utf8");
      const metadata: EncryptedFileMetadata = JSON.parse(metadataJson);

      return (
        metadata.version === this.VERSION &&
        metadata.algorithm === this.ALGORITHM &&
        !!metadata.iv &&
        !!metadata.tag
      );
    } catch {
      return false;
    }
  }
}

export { DatabaseFileEncryption };
