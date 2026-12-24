import { isUtf8 } from "node:buffer";
import type { Express } from "express";
import {
  execBuffer,
  execWithSudoBuffer,
  getSessionSftp,
  type SSHSession,
} from "./session.js";
import { execCollected } from "./exec-collected.js";
import { promisifySftpStat } from "./sftp-promisify.js";
import { detectBinary } from "./utils.js";

import { sendRemoteFailure } from "./error-message.js";
import {
  applyPathExpansion,
  pathExpansionWords,
  resolveHomeDirectory,
} from "./home-directory.js";
import { escapeSingleQuoted } from "../../../types/shell-quote.js";
import type { FeatureContext } from "../types.js";

import { registerFileWriteRoutes } from "./write-routes.js";
import { registerFileUploadRoutes } from "./upload-routes.js";
import { getErrorMessage } from "../../utils/error-message.js";

type FileContentRoutesDeps = {
  ctx: FeatureContext;
  sshSessions: Record<string, SSHSession>;
  verifySessionOwnership: (session: SSHSession, userId: string) => boolean;
};

export function registerFileContentRoutes(
  app: Express,
  { ctx, sshSessions, verifySessionOwnership }: FileContentRoutesDeps,
): void {
  /**
   * @openapi
   * /plugin-api/file-manager/identifySymlink:
   *   get:
   *     summary: Identify symbolic link
   *     description: Identifies the target of a symbolic link.
   *     tags:
   *       - File Manager
   *     parameters:
   *       - in: query
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: path
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Symbolic link information.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       422:
   *         description: The host refused it, the answer says why.
   *       500:
   *         description: Failed to identify symbolic link.
   */
  app.get("/identifySymlink", (req, res) => {
    const sessionId = req.query.sessionId as string;
    const sshConn = sshSessions[sessionId];
    const linkPath = req.query.path as string;
    const userId = ctx.currentActor()!;

    if (!sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }

    if (!sshConn?.isConnected) {
      return res.status(400).json({ error: "SSH connection not established" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    if (!linkPath) {
      return res.status(400).json({ error: "Link path is required" });
    }

    sshConn.lastActive = Date.now();

    const escapedPath = escapeSingleQuoted(linkPath);
    const command = `stat -L -c "%F" '${escapedPath}' && readlink -f '${escapedPath}'`;

    execCollected(sshConn, command, (err, stream) => {
      if (err) {
        ctx.log.error("SSH identifySymlink error:", err);
        return sendRemoteFailure(res, "Failed to read link", err);
      }

      let data = "";
      let errorData = "";

      stream.on("data", (chunk: Buffer) => {
        data += chunk.toString();
      });

      stream.stderr.on("data", (chunk: Buffer) => {
        errorData += chunk.toString();
      });

      stream.on("close", (code) => {
        if (code !== 0) {
          ctx.log.error(
            `SSH identifySymlink command failed with code ${code}: ${errorData.replace(/\n/g, " ").trim()}`,
          );
          return res
            .status(422)
            .json({ error: `Command failed: ${errorData}` });
        }

        const [fileType, target] = data.trim().split("\n");

        res.json({
          path: linkPath,
          target: target,
          type: fileType.toLowerCase().includes("directory")
            ? "directory"
            : "file",
        });
      });

      stream.on("error", (streamErr) => {
        ctx.log.error("SSH identifySymlink stream error:", streamErr);
        if (!res.headersSent) {
          sendRemoteFailure(res, "Stream error", streamErr);
        }
      });
    });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/resolvePath:
   *   get:
   *     summary: Resolve a path with environment variables
   *     description: Expands environment variables and ~ in a path via the SSH session.
   *     tags:
   *       - File Manager
   *     parameters:
   *       - in: query
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: path
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The resolved absolute path.
   *       400:
   *         description: Missing required parameters.
   *       500:
   *         description: Failed to resolve path.
   */
  app.get("/resolvePath", (req, res) => {
    const sessionId = req.query.sessionId as string;
    const sshConn = sshSessions[sessionId];
    const rawPath = req.query.path as string;
    const userId = ctx.currentActor()!;

    if (!sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }

    if (!sshConn?.isConnected) {
      return res.status(400).json({ error: "SSH connection not established" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    if (!rawPath) {
      return res.status(400).json({ error: "Path is required" });
    }

    sshConn.lastActive = Date.now();

    void (async () => {
      // "~" is the SFTP login folder, which also knows chroots; ~user and
      // $VAR need the shell.
      const ownHome = rawPath === "~" || rawPath.startsWith("~/");
      const home = ownHome
        ? await resolveHomeDirectory(sshConn).catch(() => null)
        : null;
      const words = pathExpansionWords(rawPath);
      const values = new Map<string, string>();
      if (words.length) {
        const output = await new Promise<string>((resolve) => {
          execCollected(
            sshConn,
            `printf '%s\\n' ${words.join(" ")}`,
            (err, stream) => {
              if (err) return resolve("");
              let data = "";
              stream.on("data", (chunk: Buffer) => (data += chunk.toString()));
              stream.stderr.on("data", () => {});
              stream.on("error", () => resolve(""));
              stream.on("close", (code: number) =>
                resolve(code === 0 ? data : ""),
              );
            },
          );
        });
        const lines = output.split("\n");
        if (lines.length > words.length)
          words.forEach((word, i) => values.set(word, lines[i]));
      }
      res.json({ resolvedPath: applyPathExpansion(rawPath, home, values) });
    })().catch((error) => {
      ctx.log.error("SSH resolvePath error:", error);
      if (!res.headersSent) res.json({ resolvedPath: rawPath });
    });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/readFile:
   *   get:
   *     summary: Read a file
   *     description: Reads the content of a file from the remote host.
   *     tags:
   *       - File Manager
   *     parameters:
   *       - in: query
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: path
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The content of the file.
   *       400:
   *         description: Missing required parameters or file too large.
   *       404:
   *         description: File not found.
   *       422:
   *         description: The host refused it, the answer says why.
   *       500:
   *         description: Failed to read file.
   */
  app.get("/readFile", async (req, res) => {
    const sessionId = req.query.sessionId as string;
    const sshConn = sshSessions[sessionId];
    const filePath = req.query.path as string;
    const userId = ctx.currentActor()!;

    if (!sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }

    if (!sshConn?.isConnected) {
      return res.status(400).json({ error: "SSH connection not established" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    if (!filePath) {
      return res.status(400).json({ error: "File path is required" });
    }

    ctx.log.info(`Reading file: ${sessionId} (${filePath})`);
    sshConn.lastActive = Date.now();

    const MAX_READ_SIZE = 500 * 1024 * 1024;
    const escapedPath = escapeSingleQuoted(filePath);

    const isPermissionDenied = (message: string) =>
      message.toLowerCase().includes("permission denied");
    const isFileNotFound = (message: string) => {
      const lower = message.toLowerCase();
      return (
        lower.includes("no such file or directory") ||
        lower.includes("cannot access") ||
        lower.includes("not found") ||
        lower.includes("resource not found")
      );
    };

    try {
      try {
        const sftp = await getSessionSftp(sshConn);
        const stats = await promisifySftpStat(sftp, filePath);
        if (!stats.isFile()) {
          return res.status(400).json({ error: "Path is not a regular file" });
        }
        const tooLarge = () =>
          res.status(400).json({
            error: "File exceeds the editor read limit. Use download instead.",
            fileSize: stats.size,
            maxSize: MAX_READ_SIZE,
            tooLarge: true,
          });
        if (stats.size > MAX_READ_SIZE) return tooLarge();

        const stream = sftp.createReadStream(filePath);
        const chunks: Buffer[] = [];
        let bytes = 0;
        for await (const chunk of stream) {
          bytes += chunk.length;
          if (bytes > MAX_READ_SIZE) return tooLarge();
          chunks.push(chunk);
        }
        const content = Buffer.concat(chunks, bytes);
        const encoding =
          detectBinary(content) ||
          (req.query.preserveBytes === "true" && !isUtf8(content))
            ? "base64"
            : "utf8";
        return res.json({
          path: filePath,
          content: content.toString(encoding),
          encoding,
        });
      } catch (error) {
        if ((error as { code?: number }).code === 2) {
          return res
            .status(404)
            .json({ error: "File not found", fileNotFound: true });
        }
        // Sudo and shell-only hosts use the guarded shell path below.
      }

      let sizeResult = await execBuffer(
        sshConn,
        `stat -c%s '${escapedPath}' 2>/dev/null || wc -c < '${escapedPath}'`,
      );
      let sizeError = sizeResult.stderr || sizeResult.stdout.toString("utf8");

      if (
        sizeResult.code !== 0 &&
        isPermissionDenied(sizeError) &&
        sshConn.sudoPassword
      ) {
        sizeResult = await execWithSudoBuffer(
          sshConn,
          `stat -c%s '${escapedPath}'`,
          sshConn.sudoPassword,
        );
        sizeError = sizeResult.stderr || sizeResult.stdout.toString("utf8");
      }

      if (sizeResult.code !== 0) {
        const missing = isFileNotFound(sizeError);
        const permissionDenied = isPermissionDenied(sizeError);
        ctx.log.error(`File size check failed: ${sizeError}`);
        return res.status(missing ? 404 : permissionDenied ? 403 : 422).json({
          error: `Cannot check file size: ${sizeError}`,
          fileNotFound: missing,
          needsSudo: permissionDenied,
        });
      }

      const fileSize = parseInt(sizeResult.stdout.toString("utf8").trim(), 10);
      if (isNaN(fileSize)) {
        ctx.log.error(
          `Invalid file size response: ${sizeResult.stdout.toString("utf8")}`,
        );
        return res.status(500).json({ error: "Cannot determine file size" });
      }

      if (fileSize > MAX_READ_SIZE) {
        ctx.log.warn(
          `File too large for reading: ${sessionId} (${filePath}, size=${fileSize}, max=${MAX_READ_SIZE})`,
        );
        return res.status(400).json({
          error: `File too large to open in editor. Maximum size is ${MAX_READ_SIZE / 1024 / 1024}MB, file is ${(fileSize / 1024 / 1024).toFixed(2)}MB. Use download instead.`,
          fileSize,
          maxSize: MAX_READ_SIZE,
          tooLarge: true,
        });
      }

      let contentResult = await execBuffer(
        sshConn,
        `cat '${escapedPath}'`,
        MAX_READ_SIZE,
      );
      let contentError =
        contentResult.stderr || contentResult.stdout.toString("utf8");

      if (
        contentResult.code !== 0 &&
        isPermissionDenied(contentError) &&
        sshConn.sudoPassword
      ) {
        contentResult = await execWithSudoBuffer(
          sshConn,
          `cat '${escapedPath}'`,
          sshConn.sudoPassword,
          MAX_READ_SIZE,
        );
        contentError =
          contentResult.stderr || contentResult.stdout.toString("utf8");
      }

      if (contentResult.exceededLimit) {
        return res.status(400).json({
          error: `File grew beyond the ${MAX_READ_SIZE / 1024 / 1024}MB read limit`,
          maxSize: MAX_READ_SIZE,
          tooLarge: true,
        });
      }

      if (contentResult.code !== 0) {
        const missing = isFileNotFound(contentError);
        const permissionDenied = isPermissionDenied(contentError);
        ctx.log.error(
          `SSH readFile command failed with code ${contentResult.code}: ${contentError.replace(/\n/g, " ").trim()}`,
        );
        return res.status(missing ? 404 : permissionDenied ? 403 : 422).json({
          error: `Command failed: ${contentError}`,
          fileNotFound: missing,
          needsSudo: permissionDenied,
        });
      }

      const isBinary =
        detectBinary(contentResult.stdout) ||
        (req.query.preserveBytes === "true" && !isUtf8(contentResult.stdout));
      ctx.log.info(
        `File read successfully: ${sessionId} (${filePath}, bytes=${contentResult.stdout.length})`,
      );
      return res.json({
        content: contentResult.stdout.toString(isBinary ? "base64" : "utf8"),
        path: filePath,
        encoding: isBinary ? "base64" : "utf8",
      });
    } catch (error) {
      ctx.log.error("SSH readFile error:", error as Error);
      return sendRemoteFailure(res, "Failed to read file", error);
    }
  });

  const deps = { ctx, sshSessions, verifySessionOwnership };
  registerFileWriteRoutes(app, deps);
  registerFileUploadRoutes(app, deps);
}
