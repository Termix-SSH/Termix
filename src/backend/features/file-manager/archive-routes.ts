import type { Express } from "express";
import { createLogger } from "../shared/logger.js";
import { compress, findArchiver } from "./compress.js";
import { runCommand } from "./exec-collected.js";
import {
  buildExtractCommand,
  friendlyExtractError,
} from "./extract-archive.js";
import type { FeatureContext } from "../types.js";

import { isFullPath, openSession } from "./open-session.js";
import type { SessionStore } from "./session-store.js";

export function registerArchiveRoutes(
  app: Express,
  ctx: FeatureContext,
  store: SessionStore,
): void {
  const fileLogger = createLogger(ctx.log);
  /**
   * @openapi
   * /plugin-api/file-manager/extractArchive:
   *   post:
   *     summary: Extract archive file
   *     description: Extracts an archive file (.tar, .tar.gz, .tgz, .zip, .tar.bz2, .tbz2, .tar.xz, .txz) to a specified or default location on the remote host.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sessionId, archivePath]
   *             properties:
   *               sessionId:
   *                 type: string
   *               archivePath:
   *                 type: string
   *               extractPath:
   *                 type: string
   *     responses:
   *       200:
   *         description: Archive extracted successfully.
   *       400:
   *         description: Missing required parameters, SSH connection not established, or unsupported archive format.
   *       422:
   *         description: The host refused it, the answer says why.
   *       500:
   *         description: Failed to extract archive.
   */
  app.post("/extractArchive", async (req, res) => {
    const { sessionId, archivePath, extractPath } = req.body;
    if (!sessionId || !archivePath) {
      return res.status(400).json({ error: "Missing required parameters" });
    }
    const session = openSession(
      { ctx, ...store },
      sessionId,
      res,
      "SSH session not connected",
    );
    if (!session) return;
    store.keepSession(session);

    const plan = buildExtractCommand(archivePath, extractPath);
    if (!plan) {
      return res.status(400).json({ error: "Unsupported archive format" });
    }
    const details = {
      operation: "extract_archive",
      sessionId,
      archivePath,
      extractPath: plan.targetPath,
    };
    fileLogger.info("Extracting archive", details);
    session.activeOperations++;
    try {
      const { code, stderr } = await runCommand(session, plan.command);
      if (code !== 0) {
        fileLogger.error("Extract command failed", {
          ...details,
          exitCode: code,
          error: stderr,
        });
        return res
          .status(422)
          .json({ error: friendlyExtractError(archivePath, stderr) });
      }
      fileLogger.success("Archive extracted successfully", details);
      res.json({
        success: true,
        message: "Archive extracted successfully",
        extractPath: plan.targetPath,
      });
    } catch (error) {
      fileLogger.error("Could not extract an archive", error, details);
      res.status(500).json({ error: "Failed to execute extract command" });
    } finally {
      session.activeOperations--;
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/compressFiles:
   *   post:
   *     summary: Compress files
   *     description: Compresses files and/or directories on the remote host.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sessionId, paths, archiveName]
   *             properties:
   *               sessionId:
   *                 type: string
   *               paths:
   *                 type: array
   *                 items:
   *                   type: string
   *               archiveName:
   *                 type: string
   *               format:
   *                 type: string
   *                 description: zip (default), tar, tar.gz and so on
   *     responses:
   *       200:
   *         description: Files compressed successfully.
   *       400:
   *         description: Missing required parameters or unsupported compression format.
   *       403:
   *         description: The login may not read the files or write the archive.
   *       409:
   *         description: The archive's name is taken.
   *       422:
   *         description: The host refused it, the answer says why. With partial true the archive is there, but lacks files that could not be read.
   *       500:
   *         description: Failed to compress files.
   */
  app.post("/compressFiles", async (req, res) => {
    const { sessionId, paths, archiveName, format = "zip" } = req.body;
    if (
      !sessionId ||
      !Array.isArray(paths) ||
      paths.length === 0 ||
      !paths.every((path) => isFullPath(path) && path !== "/") ||
      typeof archiveName !== "string" ||
      !archiveName
    ) {
      return res.status(400).json({ error: "Missing required parameters" });
    }
    const session = openSession(
      { ctx, ...store },
      sessionId,
      res,
      "SSH session not connected",
    );
    if (!session) return;
    store.keepSession(session);

    const archiver = findArchiver(format);
    if (!archiver) {
      return res.status(400).json({ error: "Unsupported compression format" });
    }
    const details = {
      operation: "compress_files",
      sessionId,
      paths,
      archiveName,
      format,
    };
    fileLogger.info("Compressing files", details);
    try {
      const result = await compress(
        session,
        archiver,
        format,
        paths,
        archiveName,
      );
      if (result.status === 200) {
        fileLogger.success("Files compressed successfully", details);
        return res.json({
          success: true,
          message: "Files compressed successfully",
          archivePath: result.archivePath,
        });
      }
      const { status, ...answer } = result;
      fileLogger.warn("Compress command failed", { ...details, ...answer });
      res.status(status).json({ ...answer, partial: !!result.archivePath });
    } catch (error) {
      fileLogger.error("Could not compress files", error, details);
      res.status(500).json({ error: "Failed to execute compress command" });
    }
  });
}
