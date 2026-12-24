import { getErrorMessage } from "../utils/error-message.js";
import fs from "fs";
import path from "path";
import { databaseLogger } from "../logging/logger.js";
import { DatabaseFileEncryption } from "./database-file-encryption.js";
import { LegacySqliteDatabaseCopyStore } from "./legacy-sqlite-database-copy-store.js";

interface MigrationResult {
  success: boolean;
  error?: string;
  migratedTables: number;
  migratedRows: number;
  backupPath?: string;
  duration: number;
}

export class DatabaseMigration {
  private dataDir: string;
  private unencryptedDbPath: string;
  private encryptedDbPath: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.unencryptedDbPath = path.join(dataDir, "db.sqlite");
    this.encryptedDbPath = `${this.unencryptedDbPath}.encrypted`;
  }

  private createBackup(): string {
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backupPath = `${this.unencryptedDbPath}.migration-backup-${timestamp}`;

    try {
      fs.copyFileSync(this.unencryptedDbPath, backupPath);

      const originalSize = fs.statSync(this.unencryptedDbPath).size;
      const backupSize = fs.statSync(backupPath).size;

      if (originalSize !== backupSize) {
        throw new Error(
          `Backup size mismatch: original=${originalSize}, backup=${backupSize}`,
        );
      }

      return backupPath;
    } catch (error) {
      databaseLogger.error("Failed to create migration backup", error, {
        operation: "migration_backup_failed",
        source: this.unencryptedDbPath,
        backup: backupPath,
      });
      throw new Error(`Backup creation failed: ${getErrorMessage(error)}`, {
        cause: error,
      });
    }
  }

  async migrateDatabase(): Promise<MigrationResult> {
    const startTime = Date.now();
    let backupPath: string | undefined;
    let migratedTables = 0;
    let migratedRows = 0;

    try {
      backupPath = this.createBackup();

      const copyResult =
        new LegacySqliteDatabaseCopyStore().copyDatabaseToMemoryBuffer(
          this.unencryptedDbPath,
        );
      migratedTables = copyResult.migratedTables;
      migratedRows = copyResult.migratedRows;

      await DatabaseFileEncryption.encryptDatabaseFromBuffer(
        copyResult.buffer,
        this.encryptedDbPath,
      );

      if (
        !DatabaseFileEncryption.isEncryptedDatabaseFile(this.encryptedDbPath)
      ) {
        throw new Error("Encrypted database file verification failed");
      }

      const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
      const migratedPath = `${this.unencryptedDbPath}.migrated-${timestamp}`;

      fs.renameSync(this.unencryptedDbPath, migratedPath);

      databaseLogger.success("Database migration completed successfully", {
        operation: "migration_complete",
        migratedTables,
        migratedRows,
        duration: Date.now() - startTime,
        backupPath,
        migratedPath,
        encryptedDbPath: this.encryptedDbPath,
      });

      return {
        success: true,
        migratedTables,
        migratedRows,
        backupPath,
        duration: Date.now() - startTime,
      };
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      databaseLogger.error("Database migration failed", error, {
        operation: "migration_failed",
        migratedTables,
        migratedRows,
        duration: Date.now() - startTime,
        backupPath,
      });

      return {
        success: false,
        error: errorMessage,
        migratedTables,
        migratedRows,
        backupPath,
        duration: Date.now() - startTime,
      };
    }
  }
}
