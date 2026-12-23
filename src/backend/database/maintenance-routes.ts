import type { Express, RequestHandler } from "express";
import fs from "fs";
import path from "path";
import { apiLogger } from "../logging/logger.js";
import { DatabaseFileEncryption } from "./database-file-encryption.js";
import { DatabaseMigration } from "./database-migration.js";
import { resolveRestorePaths } from "./restore-paths.js";
import { readDiskSpace } from "../notify/disk-watch.js";

export function registerDiskSpaceRoute(
  app: Express,
  requireAdmin: RequestHandler,
): void {
  /**
   * @openapi
   * /database/disk-space:
   *   get:
   *     summary: Get the free space of the data disk
   *     description: Admin only. Free and total bytes of the disk that holds the data folder, and whether it is low.
   *     tags:
   *       - Database
   *     responses:
   *       200:
   *         description: The disk space, or nulls where the platform cannot say.
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 freeBytes:
   *                   type: integer
   *                   nullable: true
   *                 totalBytes:
   *                   type: integer
   *                   nullable: true
   *                 level:
   *                   type: string
   *                   enum: [ok, low, full]
   *       401:
   *         description: Not signed in.
   *       403:
   *         description: Not an admin.
   */
  app.get("/database/disk-space", requireAdmin, async (_req, res) => {
    const space = await readDiskSpace();
    res.json(space ?? { freeBytes: null, totalBytes: null, level: "ok" });
  });
}

export function registerRestoreRoute(
  app: Express,
  requireAdmin: RequestHandler,
): void {
  /**
   * @openapi
   * /database/restore:
   *   post:
   *     summary: Restore database from backup
   *     description: Restores the database from an encrypted backup file.
   *     tags:
   *       - Database
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               backupPath:
   *                 type: string
   *               targetPath:
   *                 type: string
   *     responses:
   *       200:
   *         description: Database restored successfully.
   *       400:
   *         description: Backup path is required or invalid encrypted backup file.
   *       500:
   *         description: Database restore failed.
   */
  app.post("/database/restore", requireAdmin, async (req, res) => {
    try {
      if (!req.body.backupPath) {
        return res.status(400).json({ error: "Backup path is required" });
      }

      const paths = resolveRestorePaths(
        process.env.DATA_DIR || "./db/data",
        req.body.backupPath,
        req.body.targetPath,
      );
      if (!paths) {
        return res
          .status(400)
          .json({ error: "Backup and target must be inside the data folder" });
      }
      const { backupPath, targetPath } = paths;

      if (!DatabaseFileEncryption.isEncryptedDatabaseFile(backupPath)) {
        return res.status(400).json({ error: "Invalid encrypted backup file" });
      }

      const restoredPath =
        await DatabaseFileEncryption.restoreFromEncryptedBackup(
          backupPath,
          targetPath,
        );

      res.json({
        success: true,
        message: "Database restored successfully",
        restoredPath,
      });
    } catch (error) {
      apiLogger.error("Database restore failed", error, {
        operation: "database_restore_api_failed",
      });
      res.status(500).json({
        error: "Database restore failed",
      });
    }
  });
}

export function registerMigrationRoutes(
  app: Express,
  authenticateJWT: RequestHandler,
  requireAdmin: RequestHandler,
): void {
  /**
   * @openapi
   * /database/migration/status:
   *   get:
   *     summary: Get database migration status
   *     description: Returns the status of the database migration.
   *     tags:
   *       - Database
   *     responses:
   *       200:
   *         description: Migration status.
   *       500:
   *         description: Failed to get migration status.
   */
  app.get(
    "/database/migration/status",
    authenticateJWT,
    requireAdmin,
    async (req, res) => {
      try {
        const dataDir = process.env.DATA_DIR || "./db/data";
        const migration = new DatabaseMigration(dataDir);
        const status = migration.checkMigrationStatus();

        const dbPath = path.join(dataDir, "db.sqlite");
        const encryptedDbPath = fs.existsSync(dbPath + ".pages")
          ? dbPath + ".pages"
          : dbPath + ".encrypted";

        const files = fs.readdirSync(dataDir);
        const backupFiles = files.filter((f) =>
          f.includes(".migration-backup-"),
        );
        const migratedFiles = files.filter((f) => f.includes(".migrated-"));

        let unencryptedSize = 0;
        let encryptedSize = 0;

        if (status.hasUnencryptedDb) {
          try {
            unencryptedSize = fs.statSync(dbPath).size;
          } catch {
            // expected - file may not exist
          }
        }

        if (status.hasEncryptedDb) {
          try {
            encryptedSize = fs.statSync(encryptedDbPath).size;
          } catch {
            // expected - file may not exist
          }
        }

        res.json({
          migrationStatus: status,
          files: {
            unencryptedDbSize: unencryptedSize,
            encryptedDbSize: encryptedSize,
            backupFiles: backupFiles.length,
            migratedFiles: migratedFiles.length,
          },
        });
      } catch (error) {
        apiLogger.error("Failed to get migration status", error, {
          operation: "migration_status_api_failed",
        });
        res.status(500).json({
          error: "Failed to get migration status",
        });
      }
    },
  );

  /**
   * @openapi
   * /database/migration/history:
   *   get:
   *     summary: Get database migration history
   *     description: Returns the history of database migrations.
   *     tags:
   *       - Database
   *     responses:
   *       200:
   *         description: Migration history.
   *       500:
   *         description: Failed to get migration history.
   */
  app.get(
    "/database/migration/history",
    authenticateJWT,
    requireAdmin,
    async (req, res) => {
      try {
        const dataDir = process.env.DATA_DIR || "./db/data";

        const files = fs.readdirSync(dataDir);

        const backupFiles = files
          .filter((f) => f.includes(".migration-backup-"))
          .map((f) => {
            const filePath = path.join(dataDir, f);
            const stats = fs.statSync(filePath);
            return {
              name: f,
              size: stats.size,
              created: stats.birthtime,
              modified: stats.mtime,
              type: "backup",
            };
          })
          .sort((a, b) => b.modified.getTime() - a.modified.getTime());

        const migratedFiles = files
          .filter((f) => f.includes(".migrated-"))
          .map((f) => {
            const filePath = path.join(dataDir, f);
            const stats = fs.statSync(filePath);
            return {
              name: f,
              size: stats.size,
              created: stats.birthtime,
              modified: stats.mtime,
              type: "migrated",
            };
          })
          .sort((a, b) => b.modified.getTime() - a.modified.getTime());

        res.json({
          files: [...backupFiles, ...migratedFiles],
          summary: {
            totalBackups: backupFiles.length,
            totalMigrated: migratedFiles.length,
            oldestBackup:
              backupFiles.length > 0
                ? backupFiles[backupFiles.length - 1].created
                : null,
            newestBackup:
              backupFiles.length > 0 ? backupFiles[0].created : null,
          },
        });
      } catch (error) {
        apiLogger.error("Failed to get migration history", error, {
          operation: "migration_history_api_failed",
        });
        res.status(500).json({
          error: "Failed to get migration history",
        });
      }
    },
  );
}
