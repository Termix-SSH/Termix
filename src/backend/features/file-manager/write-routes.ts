import type { Express } from "express";
import { execWithSudo, getSessionSftp, type SSHSession } from "./session.js";
import { execCollected } from "./exec-collected.js";

import { sendRemoteFailure } from "./error-message.js";

import { escapeSingleQuoted, shellQuote } from "../../../types/shell-quote.js";
import type { FeatureContext } from "../types.js";
import {
  SUDO_INLINE_MAX_BYTES,
  decodeWriteContent,
  restoreModeIfChanged,
  sudoWriteViaTempFile,
} from "./write-content.js";

type FileContentRoutesDeps = {
  ctx: FeatureContext;
  sshSessions: Record<string, SSHSession>;
  verifySessionOwnership: (session: SSHSession, userId: string) => boolean;
};

/** Saving a file from the editor. */
export function registerFileWriteRoutes(
  app: Express,
  { ctx, sshSessions, verifySessionOwnership }: FileContentRoutesDeps,
): void {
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
   *       422:
   *         description: The host refused it, the answer says why.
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
      const chmodCommand = `chmod -- ${permissions} '${escapedPath}' && echo "SUCCESS"`;

      execCollected(sshConn, chmodCommand, (err, stream) => {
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

        execCollected(sshConn, writeCommand, (err, stream) => {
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
                res.status(isPermDenied ? 403 : 422).json({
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
}
