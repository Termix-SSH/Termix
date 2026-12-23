import { pipelineWriteToSftp } from "./sftp-pipelined-write.js";
import type { Express, Request, Response } from "express";
import { receiveUpload } from "../../http/streamed-upload.js";
import {
  execChannel,
  getLiveSessionSftp,
  SessionLostError,
  type SSHSession,
} from "./session.js";
import {
  assertNoLinksBelow,
  buildLinkGuardCommand,
  UploadGuardError,
} from "./upload-guard.js";
import { sendRemoteFailure } from "./error-message.js";
import { escapeSingleQuoted } from "../../../types/shell-quote.js";
import type { FeatureContext } from "../types.js";

type FileContentRoutesDeps = {
  ctx: FeatureContext;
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

/** Uploads sent as a raw stream, whole or in chunks. */
export function registerFileStreamUploadRoutes(
  app: Express,
  { ctx, sshSessions, verifySessionOwnership }: FileContentRoutesDeps,
): void {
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

    let handled = false;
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

    receiveUpload(
      req,
      res,
      ({ name: fileName, stream: fileStream }, field) => {
        handled = true;
        const sessionId = field("sessionId");
        const remotePath = field("path");
        // Legacy desktop transfers omit this field; browser batches always send a decision.
        const overwrite = field("overwrite") !== "false";
        // When set, nothing below this folder may be a link (browser batches).
        const uploadRoot = field("uploadRoot");

        if (!sessionId || !remotePath) {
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
      (err) => {
        if (err)
          ctx.log.error("Stream upload body failed to parse:", err as Error);
        if ((!err && handled) || resolved || requestAborted) return;
        resolved = true;
        res.status(400).json({
          error: err ? "Upload body is not valid" : "No file was sent",
        });
      },
    );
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
