import type { Express } from "express";
import { execChannel, getSessionSftp, type SSHSession } from "./session.js";

import { sendRemoteFailure } from "./error-message.js";

import { escapeSingleQuoted } from "../../../types/shell-quote.js";
import type { FeatureContext } from "../types.js";

import { registerFileStreamUploadRoutes } from "./stream-upload-routes.js";

type FileContentRoutesDeps = {
  ctx: FeatureContext;
  sshSessions: Record<string, SSHSession>;
  verifySessionOwnership: (session: SSHSession, userId: string) => boolean;
};

/** Uploads: one request, a stream, or chunks. */
export function registerFileUploadRoutes(
  app: Express,
  { ctx, sshSessions, verifySessionOwnership }: FileContentRoutesDeps,
): void {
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

  registerFileStreamUploadRoutes(app, {
    ctx,
    sshSessions,
    verifySessionOwnership,
  });
}
