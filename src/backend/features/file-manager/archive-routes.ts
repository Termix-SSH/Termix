import type { Express } from "express";
import { createLogger } from "../shared/logger.js";
import { runCommand } from "./exec-collected.js";
import {
  buildExtractCommand,
  friendlyExtractError,
} from "./extract-archive.js";
import { shellQuote } from "../../../types/shell-quote.js";
import type { FeatureContext } from "../types.js";

import { joinPath, openSession } from "./open-session.js";
import type { SessionStore } from "./session-store.js";

const TAR = "Usually pre-installed on Linux/Unix systems";
const ARCHIVERS: Record<string, { command: string; install: string }> = {
  zip: {
    command: "zip -r",
    install: "apt install zip / yum install zip / brew install zip",
  },
  "tar.gz": { command: "tar -czf", install: TAR },
  tgz: { command: "tar -czf", install: TAR },
  "tar.bz2": { command: "tar -cjf", install: TAR },
  tbz2: { command: "tar -cjf", install: TAR },
  "tar.xz": { command: "tar -cJf", install: TAR },
  tar: { command: "tar -cf", install: TAR },
  "7z": {
    command: "7z a",
    install: "apt install p7zip-full / yum install p7zip / brew install p7zip",
  },
};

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
    store.scheduleSessionCleanup(sessionId);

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
   *     responses:
   *       200:
   *         description: Files compressed successfully.
   *       400:
   *         description: Missing required parameters or unsupported compression format.
   *       422:
   *         description: The host refused it, the answer says why.
   *       500:
   *         description: Failed to compress files.
   */
  app.post("/compressFiles", async (req, res) => {
    const { sessionId, paths, archiveName, format = "zip" } = req.body;
    if (
      !sessionId ||
      !Array.isArray(paths) ||
      paths.length === 0 ||
      !paths.every((path) => typeof path === "string") ||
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
    store.scheduleSessionCleanup(sessionId);

    const archiver = Object.hasOwn(ARCHIVERS, format)
      ? ARCHIVERS[format]
      : undefined;
    if (!archiver) {
      return res.status(400).json({ error: "Unsupported compression format" });
    }
    const folder = paths[0].slice(0, paths[0].lastIndexOf("/")) || "/";
    const names = paths
      .map((path) => shellQuote(`./${path.split("/").pop()}`))
      .join(" ");
    const archivePath = archiveName.includes("/")
      ? archiveName
      : joinPath(folder, archiveName);
    const command = `cd ${shellQuote(folder)} && ${archiver.command} ${shellQuote(archivePath)} -- ${names}`;

    const details = {
      operation: "compress_files",
      sessionId,
      paths,
      archivePath,
      format,
    };
    fileLogger.info("Compressing files", details);
    try {
      const { code, stdout, stderr } = await runCommand(session, command);
      if (code === 0) {
        fileLogger.success("Files compressed successfully", details);
        return res.json({
          success: true,
          message: "Files compressed successfully",
          archivePath,
        });
      }
      // zip says what went wrong on stdout.
      const reason = `${stderr.slice(-4096)}\n${stdout.slice(-4096)}`;
      fileLogger.error("Compress command failed", {
        ...details,
        exitCode: code,
        error: reason.trim(),
      });
      if (/permission denied|read-only file system/i.test(reason)) {
        return res.status(403).json({
          error:
            "The SSH user does not have permission to create the archive or read all selected files",
        });
      }
      const missing = code === 127 || stderr.includes("command not found");
      res.status(422).json({
        error: missing
          ? `Command '${archiver.command.split(" ")[0]}' not found on remote server. Please install it first: ${archiver.install}`
          : "Failed to compress files",
      });
    } catch (error) {
      fileLogger.error("Could not compress files", error, details);
      res.status(500).json({ error: "Failed to execute compress command" });
    }
  });
}
