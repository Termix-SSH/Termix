import type { Express, RequestHandler } from "express";
import multer from "multer";
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import type Database from "better-sqlite3";
import { apiLogger } from "../logging/logger.js";
import { getErrorMessage } from "../utils/error-message.js";
import { userWithOpenData } from "./data-file-user.js";
import { openImportFile } from "./import-file.js";
import { importDatabase } from "./import-database.js";
import type { AuthenticatedRequest } from "../../types/index.js";

/** Where an import file waits while it is read. */
function uploadsDir(): string {
  return path.join(process.env.DATA_DIR || "./db/data", "uploads");
}

/** An import that was cut off leaves its file, with passwords in plain text. */
export function emptyUploadsDir(): void {
  fs.rmSync(uploadsDir(), { recursive: true, force: true });
  fs.mkdirSync(uploadsDir(), { recursive: true });
}

export function registerImportRoute(
  app: Express,
  authenticateJWT: RequestHandler,
): void {
  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, uploadsDir());
    },
    filename: (_req, _file, cb) => {
      cb(null, `${Date.now()}-${randomUUID()}.sqlite`);
    },
  });

  const upload = multer({
    storage,
    limits: {
      fileSize: 1024 * 1024 * 1024,
      files: 1,
    },
    fileFilter: (_req, file, cb) => {
      if (
        file.originalname.endsWith(".termix-export.sqlite") ||
        file.originalname.endsWith(".sqlite")
      ) {
        cb(null, true);
      } else {
        cb(
          Object.assign(
            new Error("Only .termix-export.sqlite files are allowed"),
            { status: 400 },
          ),
        );
      }
    },
  });

  /**
   * @openapi
   * /database/import:
   *   post:
   *     summary: Import user data
   *     description: Imports user data from a SQLite database file.
   *     tags:
   *       - Database
   *     requestBody:
   *       required: true
   *       content:
   *         multipart/form-data:
   *           schema:
   *             type: object
   *             properties:
   *               file:
   *                 type: string
   *                 format: binary
   *               password:
   *                 type: string
   *     responses:
   *       200:
   *         description: Incremental import completed successfully.
   *       400:
   *         description: No file uploaded or password required for import.
   *       401:
   *         description: Invalid password.
   *       500:
   *         description: Failed to import SQLite data.
   */
  app.post(
    "/database/import",
    authenticateJWT,
    upload.single("file"),
    async (req, res) => {
      try {
        if (!req.file) {
          return res.status(400).json({ error: "No file uploaded" });
        }

        const userId = (req as AuthenticatedRequest).userId;

        const user = await userWithOpenData(userId, res);
        if (!user) return;

        apiLogger.info("Importing SQLite data", {
          operation: "sqlite_import_api",
          userId,
          filename: req.file.originalname,
          fileSize: req.file.size,
        });

        let importDb: Database.Database;
        try {
          importDb = openImportFile(req.file.path);
        } catch (error) {
          return res.status(400).json({
            error: "Failed to open SQLite database",
            details: getErrorMessage(error),
          });
        }

        let summary;
        try {
          summary = await importDatabase(importDb, user);
        } finally {
          importDb.close();
        }

        res.json({
          success: true,
          message: "Incremental import completed successfully",
          summary,
        });
        apiLogger.success("SQLite data imported successfully", {
          operation: "sqlite_import_api_success",
          userId,
          summary,
        });
      } catch (error) {
        apiLogger.error("SQLite import failed", error, {
          operation: "sqlite_import_api_failed",
          userId: (req as AuthenticatedRequest).userId,
        });
        res.status(500).json({
          error: "Failed to import SQLite data",
        });
      } finally {
        if (req.file) {
          try {
            fs.rmSync(req.file.path, { force: true });
          } catch {
            apiLogger.warn("Failed to clean up uploaded file", {
              operation: "file_cleanup_warning",
              filePath: req.file.path,
            });
          }
        }
      }
    },
  );
}
