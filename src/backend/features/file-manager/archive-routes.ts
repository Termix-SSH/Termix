import type { Express } from "express";
import { createLogger } from "../shared/logger.js";
import { execCollected } from "./exec-collected.js";
import {
  buildExtractCommand,
  friendlyExtractError,
} from "./extract-archive.js";
import { escapeSingleQuoted } from "../../../types/shell-quote.js";
import type { FeatureContext } from "../types.js";

import type { SessionStore } from "./session-store.js";

export function registerArchiveRoutes(
  app: Express,
  ctx: FeatureContext,
  store: SessionStore,
): void {
  const { sshSessions, scheduleSessionCleanup, verifySessionOwnership } = store;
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
    const userId = ctx.currentActor();

    if (!sessionId || !archivePath) {
      return res.status(400).json({ error: "Missing required parameters" });
    }
    const session = sshSessions[sessionId];
    if (!session || !session.isConnected) {
      return res.status(400).json({ error: "SSH session not connected" });
    }
    if (!userId || !verifySessionOwnership(session, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    session.lastActive = Date.now();
    scheduleSessionCleanup(sessionId);

    const plan = buildExtractCommand(archivePath, extractPath);
    if (!plan) {
      return res.status(400).json({ error: "Unsupported archive format" });
    }
    const { command: extractCommand, targetPath } = plan;

    fileLogger.info("Extracting archive", {
      operation: "extract_archive",
      sessionId,
      archivePath,
      extractPath: targetPath,
      command: extractCommand,
    });

    execCollected(session, extractCommand, (err, stream) => {
      if (err) {
        fileLogger.error("SSH exec error during extract:", err, {
          operation: "extract_archive",
          sessionId,
          archivePath,
        });
        return res
          .status(500)
          .json({ error: "Failed to execute extract command" });
      }

      let errorOutput = "";
      stream.on("data", () => {});
      stream.stderr.on("data", (data: Buffer) => {
        errorOutput += data.toString();
      });
      stream.on("close", (code: number) => {
        if (code !== 0) {
          fileLogger.error("Extract command failed", {
            operation: "extract_archive",
            sessionId,
            archivePath,
            exitCode: code,
            error: errorOutput,
          });

          return res
            .status(422)
            .json({ error: friendlyExtractError(archivePath, errorOutput) });
        }

        fileLogger.success("Archive extracted successfully", {
          operation: "extract_archive",
          sessionId,
          archivePath,
          extractPath: targetPath,
        });
        res.json({
          success: true,
          message: "Archive extracted successfully",
          extractPath: targetPath,
        });
      });

      stream.on("error", (streamErr) => {
        fileLogger.error("SSH extractArchive stream error:", streamErr, {
          operation: "extract_archive",
          sessionId,
          archivePath,
        });
        if (!res.headersSent) {
          res
            .status(500)
            .json({ error: "Stream error while extracting archive" });
        }
      });
    });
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
    const { sessionId, paths, archiveName, format } = req.body;
    const userId = ctx.currentActor();

    if (
      !sessionId ||
      !paths ||
      !Array.isArray(paths) ||
      paths.length === 0 ||
      !archiveName
    ) {
      return res.status(400).json({ error: "Missing required parameters" });
    }
    const session = sshSessions[sessionId];
    if (!session || !session.isConnected) {
      return res.status(400).json({ error: "SSH session not connected" });
    }
    if (!userId || !verifySessionOwnership(session, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    session.lastActive = Date.now();
    scheduleSessionCleanup(sessionId);

    const compressionFormat = format || "zip";
    let compressCommand: string;

    const firstPath = paths[0];
    const workingDir =
      firstPath.substring(0, firstPath.lastIndexOf("/")) || "/";
    const fileNames = paths
      .map((p) => {
        const name = p.split("/").pop();
        return `'./${escapeSingleQuoted(name || "")}'`;
      })
      .join(" ");

    let archivePath = "";
    if (archiveName.includes("/")) {
      archivePath = archiveName;
    } else {
      archivePath = workingDir.endsWith("/")
        ? `${workingDir}${archiveName}`
        : `${workingDir}/${archiveName}`;
    }

    const escapedDir = escapeSingleQuoted(workingDir);
    const escapedArchive = escapeSingleQuoted(archivePath);

    if (compressionFormat === "zip") {
      compressCommand = `cd '${escapedDir}' && zip -r '${escapedArchive}' -- ${fileNames}`;
    } else if (compressionFormat === "tar.gz" || compressionFormat === "tgz") {
      compressCommand = `cd '${escapedDir}' && tar -czf '${escapedArchive}' -- ${fileNames}`;
    } else if (
      compressionFormat === "tar.bz2" ||
      compressionFormat === "tbz2"
    ) {
      compressCommand = `cd '${escapedDir}' && tar -cjf '${escapedArchive}' -- ${fileNames}`;
    } else if (compressionFormat === "tar.xz") {
      compressCommand = `cd '${escapedDir}' && tar -cJf '${escapedArchive}' -- ${fileNames}`;
    } else if (compressionFormat === "tar") {
      compressCommand = `cd '${escapedDir}' && tar -cf '${escapedArchive}' -- ${fileNames}`;
    } else if (compressionFormat === "7z") {
      compressCommand = `cd '${escapedDir}' && 7z a '${escapedArchive}' -- ${fileNames}`;
    } else {
      return res.status(400).json({ error: "Unsupported compression format" });
    }

    fileLogger.info("Compressing files", {
      operation: "compress_files",
      sessionId,
      paths,
      archivePath,
      format: compressionFormat,
      command: compressCommand,
    });

    execCollected(session, compressCommand, (err, stream) => {
      if (err) {
        fileLogger.error("SSH exec error during compress:", err, {
          operation: "compress_files",
          sessionId,
          paths,
        });
        return res
          .status(500)
          .json({ error: "Failed to execute compress command" });
      }

      let errorOutput = "";
      let zipOutput = "";
      stream.on("data", (data: Buffer) => {
        if (compressionFormat === "zip") {
          zipOutput = (zipOutput + data.toString()).slice(-4096);
        }
      });
      stream.stderr.on("data", (data: Buffer) => {
        errorOutput = (errorOutput + data.toString()).slice(-4096);
      });
      stream.on("close", (code: number) => {
        if (res.headersSent) return;
        if (code !== 0) {
          const details = `${errorOutput}\n${zipOutput}`;
          fileLogger.error("Compress command failed", {
            operation: "compress_files",
            sessionId,
            paths,
            archivePath,
            exitCode: code,
            error: details.trim(),
          });

          if (/permission denied|read-only file system/i.test(details)) {
            return res.status(403).json({
              error:
                "The SSH user does not have permission to create the archive or read all selected files",
            });
          }

          let friendlyError = "Failed to compress files";
          if (code === 127 || errorOutput.includes("command not found")) {
            const commandMap: Record<string, { cmd: string; install: string }> =
              {
                zip: {
                  cmd: "zip",
                  install:
                    "apt install zip / yum install zip / brew install zip",
                },
                "tar.gz": {
                  cmd: "tar",
                  install: "Usually pre-installed on Linux/Unix systems",
                },
                "tar.bz2": {
                  cmd: "tar",
                  install: "Usually pre-installed on Linux/Unix systems",
                },
                "tar.xz": {
                  cmd: "tar",
                  install: "Usually pre-installed on Linux/Unix systems",
                },
                tar: {
                  cmd: "tar",
                  install: "Usually pre-installed on Linux/Unix systems",
                },
                "7z": {
                  cmd: "7z",
                  install:
                    "apt install p7zip-full / yum install p7zip / brew install p7zip",
                },
              };
            const info = commandMap[compressionFormat];
            if (info) {
              friendlyError = `Command '${info.cmd}' not found on remote server. Please install it first: ${info.install}`;
            }
          }
          return res.status(422).json({ error: friendlyError });
        }

        fileLogger.success("Files compressed successfully", {
          operation: "compress_files",
          sessionId,
          paths,
          archivePath,
          format: compressionFormat,
        });
        res.json({
          success: true,
          message: "Files compressed successfully",
          archivePath,
        });
      });

      stream.on("error", (streamErr) => {
        fileLogger.error("SSH compressFiles stream error:", streamErr, {
          operation: "compress_files",
          sessionId,
          paths,
        });
        if (!res.headersSent) {
          res
            .status(500)
            .json({ error: "Stream error while compressing files" });
        }
      });
    });
  });
}
