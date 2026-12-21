import { isUtf8 } from "node:buffer";
import { pipelineWriteToSftp } from "./sftp-pipelined-write.js";
import { randomUUID } from "node:crypto";
import type { Express, Request, Response } from "express";
import Busboy from "busboy";
import type { PluginContext } from "../../plugins/sdk/backend.js";
import {
  execBuffer,
  execChannel,
  execWithSudo,
  execWithSudoBuffer,
  getLiveSessionSftp,
  getSessionSftp,
  SessionLostError,
  type SSHSession,
} from "./session.js";
import { promisifySftpStat } from "./sftp-promisify.js";
import { detectBinary } from "./utils.js";
import {
  assertNoLinksBelow,
  buildLinkGuardCommand,
  UploadGuardError,
} from "./upload-guard.js";
import { sendRemoteFailure } from "./error-message.js";
import {
  applyPathExpansion,
  pathExpansionWords,
  resolveHomeDirectory,
} from "./home-directory.js";
import { escapeSingleQuoted, shellQuote } from "../../../types/shell-quote.js";

type FileContentRoutesDeps = {
  ctx: PluginContext;
  sshSessions: Record<string, SSHSession>;
  verifySessionOwnership: (session: SSHSession, userId: string) => boolean;
};

const getRequiredQueryParam = (
  value: string | string[] | undefined,
): string | undefined => {
  if (Array.isArray(value)) return value[0];
  return value;
};

const parseByteOffset = (value: string | undefined): number | null => {
  if (!value) return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return null;
  return parsed;
};

/**
 * The editor sends text. Binary callers say so with encoding "base64";
 * guessing breaks text that happens to be valid base64.
 */
/**
 * Puts a file's mode back after a save. Writing over a file keeps its mode,
 * so usually there is nothing to do, and a chmod would fail for a file the
 * user may write but does not own.
 */
export function restoreModeIfChanged(
  sftp: Pick<import("ssh2").SFTPWrapper, "stat" | "chmod">,
  filePath: string,
  mode: number,
  done: (error?: Error | null) => void,
): void {
  sftp.stat(filePath, (statErr, stats) => {
    if (!statErr && stats && (stats.mode & 0o7777) === mode) {
      done();
      return;
    }
    sftp.chmod(filePath, mode, (chmodErr) => done(chmodErr));
  });
}

export function decodeWriteContent(
  content: unknown,
  encoding?: unknown,
): Buffer {
  if (Buffer.isBuffer(content)) return content;
  if (typeof content === "string") {
    return Buffer.from(content, encoding === "base64" ? "base64" : "utf8");
  }
  return Buffer.from(content as ArrayLike<number>);
}

/** Above this a sudo save goes through a temp file; argv caps out near 128 KB. */
export const SUDO_INLINE_MAX_BYTES = 64 * 1024;

/**
 * Saves a file the user cannot write by uploading it to a private temp file
 * and copying it over the target with sudo. cat into the existing file keeps
 * its owner and mode. The temp file is always removed.
 */
export async function sudoWriteViaTempFile(
  session: SSHSession,
  content: Buffer,
  targetPath: string,
  sudoPassword: string,
): Promise<boolean> {
  const sftp = await getSessionSftp(session);
  const tempPath = `/tmp/termix-save-${randomUUID()}`;
  await new Promise<void>((resolve, reject) =>
    sftp.writeFile(tempPath, content, { mode: 0o600, flag: "wx" }, (err) =>
      err ? reject(err) : resolve(),
    ),
  );
  try {
    const script = `cat ${shellQuote(tempPath)} > ${shellQuote(targetPath)} && echo SUCCESS`;
    const result = await execWithSudo(
      session,
      `sh -c ${shellQuote(script)}`,
      sudoPassword,
    );
    return result.code === 0 && result.stdout.includes("SUCCESS");
  } finally {
    await new Promise<void>((resolve) =>
      sftp.unlink(tempPath, () => resolve()),
    );
  }
}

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

    execChannel(sshConn, command, (err, stream) => {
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
            .status(500)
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
          execChannel(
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
        return res.status(missing ? 404 : permissionDenied ? 403 : 500).json({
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
        return res.status(missing ? 404 : permissionDenied ? 403 : 500).json({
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
      const message = error instanceof Error ? error.message : String(error);
      ctx.log.error("SSH readFile error:", error as Error);
      return res.status(500).json({ error: message });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/writeFile:
   *   post:
   *     summary: Write to a file
   *     description: Writes content to a file on the remote host and preserves the existing permissions when the file already exists.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               sessionId:
   *                 type: string
   *               path:
   *                 type: string
   *               content:
   *                 type: string
   *               encoding:
   *                 type: string
   *                 enum: [utf8, base64]
   *                 description: How content is encoded. Defaults to utf8.
   *     responses:
   *       200:
   *         description: File written successfully.
   *       403:
   *         description: Permission denied; needsSudo is set when a sudo password would help.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       500:
   *         description: Failed to write file.
   */
  app.post("/writeFile", async (req, res) => {
    const { sessionId, path: filePath, content, encoding } = req.body;
    const sshConn = sshSessions[sessionId];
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

    if (content === undefined) {
      return res.status(400).json({ error: "File content is required" });
    }

    const contentLength =
      typeof content === "string" ? content.length : Buffer.byteLength(content);
    ctx.log.info(
      `Writing file: ${sessionId} (${filePath}, bytes=${contentLength})`,
    );
    sshConn.lastActive = Date.now();

    let preservedMode: number | undefined;

    const restoreOriginalMode = (
      sftp: import("ssh2").SFTPWrapper | null,
      onComplete: () => void,
    ) => {
      if (preservedMode === undefined) {
        onComplete();
        return;
      }

      const permissions = preservedMode.toString(8);

      if (sftp) {
        restoreModeIfChanged(sftp, filePath, preservedMode, (chmodErr) => {
          if (chmodErr) {
            ctx.log.warn(
              `Failed to restore file permissions after save: ${sessionId} (${filePath}, permissions=${permissions}, error=${chmodErr.message})`,
            );
          } else {
            ctx.log.info(
              `Restored file permissions after save: ${sessionId} (${filePath}, permissions=${permissions})`,
            );
          }

          onComplete();
        });
        return;
      }

      const escapedPath = escapeSingleQuoted(filePath);
      const chmodCommand = `chmod ${permissions} -- '${escapedPath}' && echo "SUCCESS"`;

      execChannel(sshConn, chmodCommand, (err, stream) => {
        if (err) {
          ctx.log.warn(
            `Failed to restore file permissions after save: ${sessionId} (${filePath}, permissions=${permissions}, error=${err.message})`,
          );
          onComplete();
          return;
        }

        let outputData = "";
        let errorData = "";

        stream.on("data", (chunk: Buffer) => {
          outputData += chunk.toString();
        });

        stream.stderr.on("data", (chunk: Buffer) => {
          errorData += chunk.toString();
        });

        stream.on("close", (code) => {
          if (outputData.includes("SUCCESS")) {
            ctx.log.info(
              `Restored file permissions after save: ${sessionId} (${filePath}, permissions=${permissions})`,
            );
          } else {
            ctx.log.warn(
              `Failed to restore file permissions after save: ${sessionId} (${filePath}, permissions=${permissions}, exitCode=${code}, error=${errorData || "Permission restore command did not report success"})`,
            );
          }

          onComplete();
        });

        stream.on("error", (streamErr) => {
          ctx.log.warn(
            `Failed to restore file permissions after save: ${sessionId} (${filePath}, permissions=${permissions}, error=${streamErr.message})`,
          );
          onComplete();
        });
      });
    };

    const trySFTP = () => {
      try {
        ctx.log.info(
          `Opening SFTP channel for writeFile: ${sessionId} (${filePath})`,
        );
        getSessionSftp(sshConn)
          .then((sftp) => {
            let fileBuffer: Buffer;
            try {
              fileBuffer = decodeWriteContent(content, encoding);
            } catch (bufferErr) {
              ctx.log.error("Buffer conversion error:", bufferErr as Error);
              if (!res.headersSent) {
                return res
                  .status(500)
                  .json({ error: "Invalid file content format" });
              }
              return;
            }

            sftp.stat(filePath, (statErr, stats) => {
              try {
                if (statErr) {
                  ctx.log.warn(
                    `Failed to read existing file permissions before save: ${sessionId} (${filePath}, error=${statErr.message})`,
                  );
                } else if (stats.isFile()) {
                  preservedMode = stats.mode & 0o7777;
                }

                const writeStream = sftp.createWriteStream(filePath);

                let hasError = false;
                let hasFinished = false;
                let isFinalizing = false;

                const finalizeSuccess = () => {
                  if (hasError || hasFinished) return;
                  hasFinished = true;
                  isFinalizing = false;
                  ctx.log.info(
                    `File written successfully: ${sessionId} (${filePath}, bytes=${fileBuffer.length})`,
                  );
                  if (!res.headersSent) {
                    res.json({
                      message: "File written successfully",
                      path: filePath,
                      toast: {
                        type: "success",
                        message: `File written: ${filePath}`,
                      },
                    });
                  }
                };

                writeStream.on("error", (streamErr) => {
                  if (hasError || hasFinished || isFinalizing) return;
                  hasError = true;
                  isFinalizing = false;
                  ctx.log.warn(
                    `SFTP write failed, trying fallback method: ${streamErr.message}`,
                  );
                  tryFallbackMethod();
                });

                const finishWrite = () => {
                  if (hasError || hasFinished || isFinalizing) return;
                  isFinalizing = true;
                  restoreOriginalMode(sftp, finalizeSuccess);
                };

                writeStream.on("finish", () => {
                  finishWrite();
                });

                writeStream.on("close", () => {
                  finishWrite();
                });

                try {
                  writeStream.write(fileBuffer);
                  writeStream.end();
                } catch (writeErr) {
                  if (hasError || hasFinished) return;
                  hasError = true;
                  isFinalizing = false;
                  ctx.log.warn(
                    `SFTP write operation failed, trying fallback method: ${(writeErr as Error).message}`,
                  );
                  tryFallbackMethod();
                }
              } catch (callbackErr) {
                ctx.log.warn(
                  `SFTP stat callback error, trying fallback method: ${(callbackErr as Error).message}`,
                );
                tryFallbackMethod();
              }
            });
          })
          .catch((err: Error) => {
            ctx.log.warn(`SFTP failed, trying fallback method: ${err.message}`);
            tryFallbackMethod();
          });
      } catch (sftpErr) {
        ctx.log.warn(
          `SFTP connection error, trying fallback method: ${(sftpErr as Error).message}`,
        );
        tryFallbackMethod();
      }
    };

    const tryFallbackMethod = () => {
      if (!sshConn?.isConnected) {
        if (!res.headersSent) {
          return res.status(500).json({ error: "SSH session disconnected" });
        }
        return;
      }
      try {
        const contentBuffer = decodeWriteContent(content, encoding);
        const base64Content = contentBuffer.toString("base64");
        const escapedPath = escapeSingleQuoted(filePath);

        // Content goes through stdin; a command line argument caps it at 128 KB.
        const writeCommand = `cat > '${escapedPath}' && echo "SUCCESS"`;

        execChannel(sshConn, writeCommand, (err, stream) => {
          if (err) {
            ctx.log.error("Fallback write command failed:", err);
            if (!res.headersSent) {
              return res.status(500).json({
                error: "Write failed",
                toast: { type: "error", message: "Write failed" },
              });
            }
            return;
          }

          let outputData = "";
          let errorData = "";

          stream.on("data", (chunk: Buffer) => {
            outputData += chunk.toString();
          });

          stream.stderr.on("data", (chunk: Buffer) => {
            errorData += chunk.toString();
          });

          stream.stderr.on("error", (stderrErr) => {
            ctx.log.error("Fallback write stderr error:", stderrErr);
          });

          stream.end(contentBuffer);

          stream.on("close", (code) => {
            if (outputData.includes("SUCCESS")) {
              restoreOriginalMode(null, () => {
                if (!res.headersSent) {
                  res.json({
                    message: "File written successfully",
                    path: filePath,
                    toast: {
                      type: "success",
                      message: `File written: ${filePath}`,
                    },
                  });
                }
              });
            } else {
              const isPermDenied = errorData
                .toLowerCase()
                .includes("permission denied");
              if (isPermDenied && sshConn.sudoPassword) {
                const sudoPassword = sshConn.sudoPassword;
                // Single quoted as a whole so the outer shell expands nothing
                // in the file name.
                const sudoWrite =
                  contentBuffer.length <= SUDO_INLINE_MAX_BYTES
                    ? execWithSudo(
                        sshConn,
                        `sh -c ${shellQuote(`echo '${base64Content}' | base64 -d > '${escapedPath}' && echo SUCCESS`)}`,
                        sudoPassword,
                      ).then(
                        ({ stdout, code: sudoCode }) =>
                          sudoCode === 0 && stdout.includes("SUCCESS"),
                      )
                    : sudoWriteViaTempFile(
                        sshConn,
                        contentBuffer,
                        filePath,
                        sudoPassword,
                      );
                sudoWrite
                  .then((written) => {
                    if (written) {
                      restoreOriginalMode(null, () => {
                        if (!res.headersSent) {
                          res.json({
                            message: "File written successfully",
                            path: filePath,
                          });
                        }
                      });
                    } else if (!res.headersSent) {
                      res
                        .status(403)
                        .json({ error: "Permission denied", needsSudo: true });
                    }
                  })
                  .catch((sudoErr: Error) => {
                    ctx.log.error("Sudo write failed:", sudoErr);
                    if (!res.headersSent) {
                      sendRemoteFailure(res, "Write failed", sudoErr);
                    }
                  });
                return;
              }
              ctx.log.error(
                `Fallback write failed with code ${code}: ${errorData}`,
              );
              if (!res.headersSent) {
                res.status(isPermDenied ? 403 : 500).json({
                  error: `Write failed: ${errorData}`,
                  needsSudo: isPermDenied,
                  toast: {
                    type: "error",
                    message: `Write failed: ${errorData}`,
                  },
                });
              }
            }
          });

          stream.on("error", (streamErr) => {
            ctx.log.error("Fallback write stream error:", streamErr);
            if (!res.headersSent) {
              sendRemoteFailure(res, "Write stream error", streamErr);
            }
          });
        });
      } catch (fallbackErr) {
        ctx.log.error("Fallback method failed:", fallbackErr as Error);
        if (!res.headersSent) {
          sendRemoteFailure(res, "All write methods failed", fallbackErr);
        }
      }
    };

    trySFTP();
  });

  /**
   * @openapi
   * /plugin-api/file-manager/uploadFile:
   *   post:
   *     summary: Upload a file
   *     description: Uploads a file to the remote host.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               sessionId:
   *                 type: string
   *               path:
   *                 type: string
   *               content:
   *                 type: string
   *               fileName:
   *                 type: string
   *     responses:
   *       200:
   *         description: File uploaded successfully.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       500:
   *         description: Failed to upload file.
   */
  app.post("/uploadFile", async (req, res) => {
    const { sessionId, path: filePath, content, fileName } = req.body;
    const sshConn = sshSessions[sessionId];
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

    if (!filePath || !fileName || content === undefined) {
      return res
        .status(400)
        .json({ error: "File path, name, and content are required" });
    }

    sshConn.lastActive = Date.now();

    const contentSize =
      typeof content === "string"
        ? Buffer.byteLength(content, "utf8")
        : content.length;

    const fullPath = filePath.endsWith("/")
      ? filePath + fileName
      : filePath + "/" + fileName;
    const uploadStartTime = Date.now();
    ctx.log.info(
      `File upload started: ${sessionId} (${fullPath}, bytes=${contentSize})`,
    );

    const trySFTP = () => {
      try {
        ctx.log.info(
          `Opening SFTP channel for uploadFile: ${sessionId} (${fullPath})`,
        );
        getSessionSftp(sshConn)
          .then((sftp) => {
            let fileBuffer;
            try {
              if (typeof content === "string") {
                fileBuffer = Buffer.from(content, "base64");
              } else if (Buffer.isBuffer(content)) {
                fileBuffer = content;
              } else {
                fileBuffer = Buffer.from(content);
              }
            } catch (bufferErr) {
              ctx.log.error("Buffer conversion error:", bufferErr as Error);
              if (!res.headersSent) {
                return res
                  .status(500)
                  .json({ error: "Invalid file content format" });
              }
              return;
            }

            const writeStream = sftp.createWriteStream(fullPath);

            let hasError = false;
            let hasFinished = false;

            writeStream.on("error", (streamErr) => {
              if (hasError || hasFinished) return;
              hasError = true;
              ctx.log.warn(
                `SFTP write failed, trying fallback method: ${streamErr.message} (sessionId=${sessionId}, fileName=${fileName}, fileSize=${contentSize})`,
              );
              tryFallbackMethod();
            });

            writeStream.on("finish", () => {
              if (hasError || hasFinished) return;
              hasFinished = true;
              ctx.log.info(
                `File upload completed: ${sessionId} (${fullPath}, bytes=${fileBuffer.length}, duration=${Date.now() - uploadStartTime}ms)`,
              );
              if (!res.headersSent) {
                res.json({
                  message: "File uploaded successfully",
                  path: fullPath,
                  toast: {
                    type: "success",
                    message: `File uploaded: ${fullPath}`,
                  },
                });
              }
            });

            writeStream.on("close", () => {
              if (hasError || hasFinished) return;
              hasFinished = true;
              ctx.log.info(
                `File upload completed: ${sessionId} (${fullPath}, bytes=${fileBuffer.length}, duration=${Date.now() - uploadStartTime}ms)`,
              );
              if (!res.headersSent) {
                res.json({
                  message: "File uploaded successfully",
                  path: fullPath,
                  toast: {
                    type: "success",
                    message: `File uploaded: ${fullPath}`,
                  },
                });
              }
            });

            try {
              writeStream.write(fileBuffer);
              writeStream.end();
            } catch (writeErr) {
              if (hasError || hasFinished) return;
              hasError = true;
              ctx.log.warn(
                `SFTP write operation failed, trying fallback method: ${(writeErr as Error).message}`,
              );
              tryFallbackMethod();
            }
          })
          .catch((err: Error) => {
            ctx.log.warn(`SFTP failed, trying fallback method: ${err.message}`);
            tryFallbackMethod();
          });
      } catch (sftpErr) {
        ctx.log.warn(
          `SFTP connection error, trying fallback method: ${(sftpErr as Error).message}`,
        );
        tryFallbackMethod();
      }
    };

    const tryFallbackMethod = () => {
      if (!sshConn?.isConnected) {
        if (!res.headersSent) {
          return res.status(500).json({ error: "SSH session disconnected" });
        }
        return;
      }
      try {
        let contentBuffer: Buffer;
        if (typeof content === "string") {
          try {
            contentBuffer = Buffer.from(content, "base64");
            if (contentBuffer.toString("base64") !== content) {
              contentBuffer = Buffer.from(content, "utf8");
            }
          } catch {
            contentBuffer = Buffer.from(content, "utf8");
          }
        } else if (Buffer.isBuffer(content)) {
          contentBuffer = content;
        } else {
          contentBuffer = Buffer.from(content);
        }
        const base64Content = contentBuffer.toString("base64");
        const chunkSize = 1000000;
        const chunks = [];

        for (let i = 0; i < base64Content.length; i += chunkSize) {
          chunks.push(base64Content.slice(i, i + chunkSize));
        }

        if (!sshConn?.isConnected) {
          ctx.log.error(
            `SSH connection lost before fallback upload: ${sessionId} (${fullPath})`,
          );
          if (!res.headersSent) {
            return res
              .status(500)
              .json({ error: "SSH connection lost during upload" });
          }
          return;
        }

        if (chunks.length === 1) {
          const escapedPath = escapeSingleQuoted(fullPath);

          const writeCommand = `echo '${chunks[0]}' | base64 -d > '${escapedPath}' && echo "SUCCESS"`;

          execChannel(sshConn, writeCommand, (err, stream) => {
            if (err) {
              ctx.log.error("Fallback upload command failed:", err);
              if (!res.headersSent) {
                return sendRemoteFailure(res, "Upload failed", err);
              }
              return;
            }

            let outputData = "";
            let errorData = "";

            stream.on("data", (chunk: Buffer) => {
              outputData += chunk.toString();
            });

            stream.stderr.on("data", (chunk: Buffer) => {
              errorData += chunk.toString();
            });

            stream.stderr.on("error", (stderrErr) => {
              ctx.log.error("Fallback upload stderr error:", stderrErr);
            });

            stream.on("close", (code) => {
              if (outputData.includes("SUCCESS")) {
                if (!res.headersSent) {
                  res.json({
                    message: "File uploaded successfully",
                    path: fullPath,
                    toast: {
                      type: "success",
                      message: `File uploaded: ${fullPath}`,
                    },
                  });
                }
              } else {
                ctx.log.error(
                  `Fallback upload failed with code ${code}: ${errorData}`,
                );
                if (!res.headersSent) {
                  res.status(500).json({
                    error: `Upload failed: ${errorData}`,
                    toast: {
                      type: "error",
                      message: `Upload failed: ${errorData}`,
                    },
                  });
                }
              }
            });

            stream.on("error", (streamErr) => {
              ctx.log.error("Fallback upload stream error:", streamErr);
              if (!res.headersSent) {
                sendRemoteFailure(res, "Upload stream error", streamErr);
              }
            });
          });
        } else {
          const escapedPath = escapeSingleQuoted(fullPath);

          let writeCommand = `> '${escapedPath}'`;

          chunks.forEach((chunk) => {
            writeCommand += ` && echo '${chunk}' | base64 -d >> '${escapedPath}'`;
          });

          writeCommand += ` && echo "SUCCESS"`;

          execChannel(sshConn, writeCommand, (err, stream) => {
            if (err) {
              ctx.log.error("Chunked fallback upload failed:", err);
              if (!res.headersSent) {
                return sendRemoteFailure(res, "Chunked upload failed", err);
              }
              return;
            }

            let outputData = "";
            let errorData = "";

            stream.on("data", (chunk: Buffer) => {
              outputData += chunk.toString();
            });

            stream.stderr.on("data", (chunk: Buffer) => {
              errorData += chunk.toString();
            });

            stream.stderr.on("error", (stderrErr) => {
              ctx.log.error("Chunked fallback upload stderr error:", stderrErr);
            });

            stream.on("close", (code) => {
              if (outputData.includes("SUCCESS")) {
                if (!res.headersSent) {
                  res.json({
                    message: "File uploaded successfully",
                    path: fullPath,
                    toast: {
                      type: "success",
                      message: `File uploaded: ${fullPath}`,
                    },
                  });
                }
              } else {
                ctx.log.error(
                  `Chunked fallback upload failed with code ${code}: ${errorData}`,
                );
                if (!res.headersSent) {
                  res.status(500).json({
                    error: `Chunked upload failed: ${errorData}`,
                    toast: {
                      type: "error",
                      message: `Chunked upload failed: ${errorData}`,
                    },
                  });
                }
              }
            });

            stream.on("error", (streamErr) => {
              ctx.log.error("Chunked fallback upload stream error:", streamErr);
              if (!res.headersSent) {
                sendRemoteFailure(
                  res,
                  "Chunked upload stream error",
                  streamErr,
                );
              }
            });
          });
        }
      } catch (fallbackErr) {
        ctx.log.error("Fallback method failed:", fallbackErr as Error);
        if (!res.headersSent) {
          sendRemoteFailure(res, "All upload methods failed", fallbackErr);
        }
      }
    };

    trySFTP();
  });

  /**
   * @openapi
   * /plugin-api/file-manager/uploadFileStream:
   *   post:
   *     summary: Stream-upload a file via multipart form
   *     description: Uploads a file to the remote host by streaming multipart form data directly into an SFTP write stream, avoiding full in-memory buffering.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         multipart/form-data:
   *           schema:
   *             type: object
   *             required:
   *               - sessionId
   *               - path
   *               - file
   *             properties:
   *               sessionId:
   *                 type: string
   *               path:
   *                 type: string
   *               file:
   *                 type: string
   *                 format: binary
   *     responses:
   *       200:
   *         description: File uploaded successfully.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       500:
   *         description: Failed to upload file.
   */
  app.post("/uploadFileStream", (req: Request, res: Response) => {
    const userId = ctx.currentActor()!;

    const contentType = req.headers["content-type"] || "";
    if (!contentType.includes("multipart/form-data")) {
      return res
        .status(400)
        .json({ error: "Expected multipart/form-data request" });
    }

    let sessionId: string | undefined;
    let remotePath: string | undefined;
    let fileName: string | undefined;
    // Legacy desktop transfers omit this field; browser batches always send a decision.
    let overwrite = true;
    // When set, nothing below this folder may be a link (browser batches).
    let uploadRoot: string | undefined;
    let uploadStartTime: number;
    let resolved = false;
    let requestAborted = false;
    let cleanupStarted = false;
    let destroyUpload: (() => void) | undefined;

    const abortUpload = () => {
      if (resolved || cleanupStarted) return;
      requestAborted = true;
      cleanupStarted = true;
      destroyUpload?.();
    };

    req.once("aborted", abortUpload);
    req.once("error", abortUpload);
    req.once("close", () => {
      if (!req.complete) abortUpload();
    });
    res.once("close", () => {
      if (!res.writableFinished) abortUpload();
    });

    // Browsers send the file name as raw UTF-8; busboy reads latin1 by default.
    const bb = Busboy({ headers: req.headers, defParamCharset: "utf8" });

    bb.on("field", (name: string, value: string) => {
      if (name === "sessionId") sessionId = value;
      if (name === "path") remotePath = value;
      if (name === "overwrite") overwrite = value !== "false";
      if (name === "uploadRoot") uploadRoot = value;
    });

    bb.on(
      "file",
      (
        fieldname: string,
        fileStream: NodeJS.ReadableStream,
        info: { filename: string; encoding: string; mimeType: string },
      ) => {
        fileName = info.filename;
        // A cut short body fails the part too; bb's error handler answers.
        fileStream.on("error", () => {});

        if (!sessionId || !remotePath || !fileName) {
          fileStream.resume();
          if (!resolved) {
            resolved = true;
            res.status(400).json({ error: "Missing sessionId or path field" });
          }
          return;
        }

        const sshConn = sshSessions[sessionId];
        if (!sshConn?.isConnected) {
          fileStream.resume();
          if (!resolved) {
            resolved = true;
            res.status(400).json({ error: "SSH connection not established" });
          }
          return;
        }

        if (!verifySessionOwnership(sshConn, userId)) {
          fileStream.resume();
          if (!resolved) {
            resolved = true;
            res.status(403).json({ error: "Session access denied" });
          }
          return;
        }

        sshConn.lastActive = Date.now();
        uploadStartTime = Date.now();

        const fullPath = remotePath.endsWith("/")
          ? remotePath + fileName
          : remotePath + "/" + fileName;

        ctx.log.info(
          `Streaming file upload started: ${sessionId} (${fullPath})`,
        );

        const uploaded = () => {
          if (resolved || requestAborted) return;
          resolved = true;
          ctx.log.info(
            `Streaming file upload completed: ${sessionId} (${fullPath}, duration=${Date.now() - uploadStartTime}ms)`,
          );
          res.json({
            message: "File uploaded successfully",
            path: fullPath,
            toast: {
              type: "success",
              message: `File uploaded: ${fullPath}`,
            },
          });
        };

        // Hosts without an SFTP server (Dropbear on routers, or SCP legacy
        // mode): write the file with cat over a plain exec channel.
        const uploadWithCat = () => {
          const escaped = escapeSingleQuoted(fullPath);
          execChannel(
            sshConn,
            `${uploadRoot ? buildLinkGuardCommand(uploadRoot, fullPath, "file") : ""}${overwrite ? "" : "set -C; "}cat > '${escaped}'`,
            (err, stream) => {
              if (requestAborted || resolved) {
                if (!err) stream.destroy();
                fileStream.resume();
                return;
              }
              if (err) {
                fileStream.resume();
                if (!resolved && !requestAborted) {
                  resolved = true;
                  sendRemoteFailure(res, "Upload failed", err);
                }
                return;
              }
              let stderr = "";
              stream.stderr.on("data", (chunk: Buffer) => {
                if (stderr.length < 4096) stderr += chunk.toString("utf8");
              });
              destroyUpload = () => stream.destroy();
              let sourceEnded = false;
              fileStream.once("end", () => {
                sourceEnded = true;
              });
              stream.on("error", (error) => {
                fileStream.unpipe(stream);
                fileStream.resume();
                if (resolved || requestAborted) return;
                resolved = true;
                ctx.log.error("Legacy SSH upload failed", error);
                res.status(500).json({ error: "Upload failed" });
              });
              stream.on("close", (code: number | null) => {
                fileStream.unpipe(stream);
                fileStream.resume();
                if (code === 0 && sourceEnded) return uploaded();
                if (resolved || requestAborted) return;
                resolved = true;
                const denied = /permission denied/i.test(stderr);
                res.status(denied ? 403 : 500).json({
                  error: `Upload failed: ${stderr.trim() || code}`,
                  ...(denied ? { needsSudo: true } : {}),
                });
              });
              fileStream.pipe(stream);
            },
          );
        };

        if (sshConn.scpLegacy) {
          uploadWithCat();
          return;
        }

        getLiveSessionSftp(sshConn)
          .then(async (sftp) => {
            if (requestAborted) {
              fileStream.resume();
              return;
            }
            if (uploadRoot) {
              await assertNoLinksBelow(sftp, uploadRoot, fullPath, "file");
            }
            const upload = pipelineWriteToSftp(sftp, fullPath, fileStream, {
              flags: overwrite ? "w" : "wx",
            });
            const removePartialFile = () => {
              upload.abort();
              if (!upload.hasOpened()) return;
              sftp.unlink(fullPath, (err) => {
                if (err) {
                  ctx.log.error(
                    "Failed to remove partial file after aborted upload:",
                    err,
                  );
                }
              });
            };
            destroyUpload = removePartialFile;

            upload.done.then(uploaded, (err: Error) => {
              ctx.log.error("SFTP write error during upload:", err);
              if (!resolved && !requestAborted) {
                resolved = true;
                sendRemoteFailure(res, "Upload failed", err);
              }
            });
          })
          .catch((err: Error) => {
            if (err instanceof UploadGuardError) {
              fileStream.resume();
              if (!resolved && !requestAborted) {
                resolved = true;
                res.status(400).json({ error: err.message });
              }
              return;
            }
            if (
              !requestAborted &&
              (/Unable to start subsystem: sftp/i.test(err.message) ||
                /Received exit code 127 while establishing SFTP session/i.test(
                  err.message,
                ))
            ) {
              ctx.log.warn(
                `No SFTP server on the host, uploading with cat: ${sessionId}`,
              );
              uploadWithCat();
              return;
            }
            fileStream.resume();
            ctx.log.error("SFTP session error during stream upload:", err);
            if (!resolved && !requestAborted) {
              resolved = true;
              if (err instanceof SessionLostError) {
                res
                  .status(400)
                  .json({ error: err.message, disconnected: true });
              } else {
                sendRemoteFailure(res, "SFTP error", err);
              }
            }
          });
      },
    );

    bb.on("error", (err: Error) => {
      ctx.log.error("Busboy parse error during stream upload:", err);
      if (!resolved && !requestAborted) {
        resolved = true;
        res.status(400).json({ error: "Upload body is not valid" });
      }
    });

    req.pipe(bb);
  });

  /**
   * @openapi
   * /plugin-api/file-manager/uploadFileChunk:
   *   post:
   *     summary: Upload one raw file chunk
   *     description: Writes a raw request body to the remote file at the supplied byte offset, allowing browser clients to avoid multipart/FormData 2GB limits.
   *     tags:
   *       - File Manager
   *     responses:
   *       200:
   *         description: Done.
   */
  app.post("/uploadFileChunk", (req: Request, res: Response) => {
    const userId = ctx.currentActor()!;
    const sessionId = getRequiredQueryParam(req.query.sessionId as string);
    const remotePath = getRequiredQueryParam(req.query.path as string);
    const fileName = getRequiredQueryParam(req.query.fileName as string);
    const offset = parseByteOffset(
      getRequiredQueryParam(req.query.offset as string),
    );
    const totalSize = parseByteOffset(
      getRequiredQueryParam(req.query.totalSize as string),
    );

    if (!sessionId || !remotePath || !fileName) {
      req.resume();
      return res
        .status(400)
        .json({ error: "Missing sessionId, path, or fileName" });
    }

    if (offset === null || totalSize === null || offset > totalSize) {
      req.resume();
      return res.status(400).json({ error: "Invalid upload offset" });
    }

    const sshConn = sshSessions[sessionId];
    if (!sshConn?.isConnected) {
      req.resume();
      return res.status(400).json({ error: "SSH connection not established" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      req.resume();
      return res.status(403).json({ error: "Session access denied" });
    }

    sshConn.lastActive = Date.now();
    const fullPath = remotePath.endsWith("/")
      ? remotePath + fileName
      : remotePath + "/" + fileName;
    let resolved = false;
    let bytesWritten = 0;
    const uploadStartTime = Date.now();
    const uploadRoot = getRequiredQueryParam(req.query.uploadRoot as string);

    let destroyUpload: (() => void) | undefined;
    res.once("close", () => {
      if (resolved || res.writableFinished) return;
      resolved = true;
      destroyUpload?.();
    });

    getLiveSessionSftp(sshConn)
      .then(async (sftp) => {
        if (resolved) return;
        if (uploadRoot) {
          await assertNoLinksBelow(sftp, uploadRoot, fullPath, "file");
          if (resolved) return;
        }
        const writeStream = sftp.createWriteStream(fullPath, {
          flags:
            offset === 0
              ? req.query.overwrite === "false"
                ? "wx"
                : "w"
              : "r+",
          start: offset,
        });
        let opened = false;
        writeStream.once("open", () => {
          opened = true;
        });
        // The client went away mid-chunk (a cancel): drop the partial file.
        destroyUpload = () => {
          req.unpipe(writeStream as unknown as NodeJS.WritableStream);
          writeStream.destroy();
          if (opened) sftp.unlink(fullPath, () => {});
        };

        const fail = (status: number, error: string) => {
          if (resolved) return;
          resolved = true;
          req.unpipe(writeStream as unknown as NodeJS.WritableStream);
          writeStream.destroy();
          res.status(status).json({ error });
        };

        writeStream.on("error", (err) => {
          ctx.log.error("SFTP write stream error during chunk upload:", err);
          fail(500, `Upload failed: ${err.message}`);
        });

        let sourceEnded = false;
        const completeChunk = () => {
          if (resolved) return;
          resolved = true;
          const nextOffset = offset + bytesWritten;
          ctx.log.info(
            `File chunk upload completed: ${sessionId} (${fullPath}, offset=${offset}, bytesWritten=${bytesWritten}, nextOffset=${nextOffset}, totalSize=${totalSize}, duration=${Date.now() - uploadStartTime}ms)`,
          );
          res.json({
            message: "File chunk uploaded successfully",
            path: fullPath,
            offset,
            bytesWritten,
            nextOffset,
            complete: nextOffset >= totalSize,
          });
        };
        writeStream.on("finish", completeChunk);
        // See uploadFileStream: ssh2's WriteStream does not emit 'finish'
        // on current Node; 'close' after the body ended is completion.
        writeStream.on("close", () => {
          if (sourceEnded) completeChunk();
        });

        req.on("error", (err) => {
          ctx.log.error("Request stream error during chunk upload:", err);
          fail(500, `Upload stream error: ${err.message}`);
        });

        if (Buffer.isBuffer(req.body)) {
          // Some middleware already drained the request into req.body;
          // there is nothing left to pipe, so write what it collected.
          bytesWritten = req.body.length;
          sourceEnded = true;
          writeStream.end(req.body);
          return;
        }

        req.on("data", (chunk: Buffer) => {
          bytesWritten += chunk.length;
        });
        req.on("end", () => {
          sourceEnded = true;
        });

        req.pipe(writeStream as unknown as NodeJS.WritableStream);
      })
      .catch((err: Error) => {
        req.resume();
        if (err instanceof UploadGuardError) {
          if (!resolved) {
            resolved = true;
            res.status(400).json({ error: err.message });
          }
          return;
        }
        ctx.log.error("SFTP session error during chunk upload:", err);
        if (!resolved) {
          resolved = true;
          sendRemoteFailure(res, "SFTP error", err);
        }
      });
  });
}
