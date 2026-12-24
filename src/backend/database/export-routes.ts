import type { Express, RequestHandler } from "express";
import fs from "fs";
import { auditSecretReveal } from "../audit/secret-reveal.js";
import { apiLogger } from "../logging/logger.js";
import { UserDataExport } from "./user-data-export.js";
import { userWithOpenData } from "./data-file-user.js";
import { writeExportDatabase } from "./export-database.js";
import {
  createExportFile,
  exportDownloadName,
  removeExportFile,
} from "./export-file.js";
import type { AuthenticatedRequest } from "../../types/index.js";

export function registerExportRoute(
  app: Express,
  authenticateJWT: RequestHandler,
): void {
  /**
   * @openapi
   * /database/export:
   *   post:
   *     summary: Export user data
   *     description: Exports the signed in user's data as a SQLite database file, with saved passwords and keys in plain text. Takes no body.
   *     tags:
   *       - Database
   *     responses:
   *       200:
   *         description: User data exported successfully.
   *       403:
   *         description: The user's data is locked; sign in again.
   *       404:
   *         description: User not found.
   *       500:
   *         description: Failed to export user data.
   */
  app.post("/database/export", authenticateJWT, async (req, res) => {
    try {
      const userId = (req as AuthenticatedRequest).userId;
      const user = await userWithOpenData(userId, res);
      if (!user) return;

      const exportFile = createExportFile();
      const filename = exportDownloadName(user.username);
      const tempPath = exportFile.path;
      apiLogger.info("Exporting user data as SQLite", {
        operation: "user_data_sqlite_export_api",
        userId,
        tempPath,
      });
      try {
        await writeExportDatabase(tempPath, user);
      } catch (writeError) {
        removeExportFile(exportFile);
        throw writeError;
      }

      await auditSecretReveal(req, {
        resourceType: "user",
        resourceId: userId,
        resourceName: user.username,
        fields: ["export"],
      });
      res.setHeader("Content-Type", "application/x-sqlite3");
      res.attachment(filename);

      const fileStream = fs.createReadStream(tempPath);

      fileStream.on("error", (streamError) => {
        apiLogger.error("File stream error during export", streamError, {
          operation: "export_file_stream_error",
          userId,
          tempPath,
        });
        if (!res.headersSent) {
          res.status(500).json({
            error: "Failed to stream export file",
          });
        }
      });

      fileStream.on("end", () => {
        apiLogger.success("User data exported as SQLite successfully", {
          operation: "user_data_sqlite_export_success",
          userId,
          filename,
        });
      });

      // "close" also fires when the client aborts mid download, which "end"
      // does not, so the decrypted export never stays behind on disk.
      fileStream.on("close", () => removeExportFile(exportFile));
      res.on("close", () => fileStream.destroy());

      fileStream.pipe(res);
    } catch (error) {
      apiLogger.error("User data SQLite export failed", error, {
        operation: "user_data_sqlite_export_failed",
      });
      res.status(500).json({
        error: "Failed to export user data",
      });
    }
  });
}

export function registerExportPreviewRoute(
  app: Express,
  authenticateJWT: RequestHandler,
): void {
  /**
   * @openapi
   * /database/export/preview:
   *   post:
   *     summary: Preview user data export
   *     description: Generates a preview of the user data export, including statistics about the data.
   *     tags:
   *       - Database
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               scope:
   *                 type: string
   *               includeCredentials:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Export preview generated successfully.
   *       500:
   *         description: Failed to generate export preview.
   */
  app.post("/database/export/preview", authenticateJWT, async (req, res) => {
    try {
      const userId = (req as AuthenticatedRequest).userId;
      const { scope = "user_data", includeCredentials = true } = req.body;

      const exportData = await UserDataExport.exportUserData(userId, {
        format: "encrypted",
        scope,
        includeCredentials,
      });

      const stats = UserDataExport.getExportStats(exportData);

      res.json({
        preview: true,
        stats,
        estimatedSize: JSON.stringify(exportData).length,
      });

      apiLogger.success("Export preview generated", {
        operation: "export_preview_api_success",
        userId,
        totalRecords: stats.totalRecords,
      });
    } catch (error) {
      apiLogger.error("Export preview failed", error, {
        operation: "export_preview_api_failed",
      });
      res.status(500).json({
        error: "Failed to generate export preview",
      });
    }
  });
}
