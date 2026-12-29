import { pipelineWriteToSftp } from "./sftp-pipelined-write.js";
import type { Express, Request, Response } from "express";
import { receiveUpload } from "../../http/streamed-upload.js";
import {
  execChannel,
  getLiveSessionSftp,
  SessionLostError,
} from "./session.js";
import {
  assertNoLinksBelow,
  buildLinkGuardCommand,
  UploadGuardError,
} from "./upload-guard.js";
import { sendRemoteFailure } from "./error-message.js";
import { speedLimits, transferIdOf } from "./speed-limit.js";
import { canRetryWithSudo, sudoReceive } from "./sudo-write-stream.js";
import {
  createPart,
  NameTakenError,
  NoPartError,
  placePart,
  setModified,
} from "./upload-parts.js";
import { escapeSingleQuoted, shellQuote } from "../../../types/shell-quote.js";
import { joinPath, openSession, type SessionDeps } from "./open-session.js";

const queryText = (value: unknown): string | undefined => {
  const first: unknown = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" ? first : undefined;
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
  deps: SessionDeps,
): void {
  const { ctx } = deps;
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
   *               transfer:
   *                 type: string
   *                 description: Groups requests for the speed limit.
   *               atomic:
   *                 type: string
   *                 enum: ["true"]
   *                 description: Write to a temporary name first.
   *               modified:
   *                 type: string
   *                 description: The file's time in milliseconds since 1970.
   *     responses:
   *       200:
   *         description: File uploaded successfully.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       422:
   *         description: The host refused it, the answer says why.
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

        const sshConn = openSession(deps, sessionId, res);
        if (!sshConn) {
          fileStream.resume();
          resolved = true;
          return;
        }
        uploadStartTime = Date.now();
        const flow = speedLimits.flow(userId, transferIdOf(field("transfer")));
        res.once("close", () => flow.close());
        const body = flow.through(fileStream);
        // Whoever writes reports the error; a late one has no other listener.
        body.on("error", () => {});
        // Folder sync writes next to the target and keeps the file's time.
        const wantsPart = field("atomic") === "true";
        const modified = Number(field("modified") || Number.NaN);

        const fullPath = joinPath(remotePath, fileName);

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
                body.destroy();
                return;
              }
              if (err) {
                body.destroy();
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
              body.once("end", () => {
                sourceEnded = true;
              });
              stream.on("error", (error: Error) => {
                body.unpipe(stream);
                body.destroy();
                if (resolved || requestAborted) return;
                resolved = true;
                ctx.log.error("Legacy SSH upload failed", error);
                res.status(500).json({ error: "Upload failed" });
              });
              stream.on("close", (code: number | null) => {
                body.unpipe(stream);
                body.destroy();
                if (code === 0 && sourceEnded) return uploaded();
                if (resolved || requestAborted) return;
                resolved = true;
                const denied = /permission denied/i.test(stderr);
                res.status(denied ? 403 : 422).json({
                  error: `Upload failed: ${stderr.trim() || code}`,
                  ...(denied ? { needsSudo: true } : {}),
                });
              });
              body.pipe(stream);
            },
          );
        };

        // Not for part files: their rename and time need the login's rights.
        const sudoHelps = (error: unknown) =>
          !wantsPart &&
          !requestAborted &&
          !resolved &&
          canRetryWithSudo(sshConn, error);
        const uploadWithSudo = () =>
          sudoReceive(
            sshConn,
            `${uploadRoot ? buildLinkGuardCommand(uploadRoot, fullPath, "file") : ""}${overwrite ? "" : "set -C; "}cat > ${shellQuote(fullPath)}`,
            body,
            (stream) => {
              destroyUpload = () => stream.destroy();
              if (requestAborted) stream.destroy();
            },
          ).then(uploaded, (error: Error) => {
            body.destroy();
            if (resolved || requestAborted) return;
            resolved = true;
            ctx.log.error("Upload with sudo failed:", error);
            sendRemoteFailure(res, "Upload failed", error);
          });

        if (sshConn.scpLegacy) {
          uploadWithCat();
          return;
        }

        getLiveSessionSftp(sshConn)
          .then(async (sftp) => {
            if (requestAborted) {
              body.destroy();
              return;
            }
            if (uploadRoot) {
              await assertNoLinksBelow(sftp, uploadRoot, fullPath, "file");
            }
            const place = wantsPart
              ? await createPart(sftp, fullPath, {
                  overwrite,
                  uploadRoot: uploadRoot || undefined,
                }).catch((error) => {
                  if (error instanceof NoPartError) return null;
                  throw error;
                })
              : null;
            const written = place?.part ?? fullPath;
            const unlink = () =>
              sftp.unlink(written, (err) => {
                if (err) {
                  ctx.log.error(
                    "Failed to remove partial file after aborted upload:",
                    err,
                  );
                }
              });
            if (requestAborted) {
              body.destroy();
              if (place) unlink();
              return;
            }
            const upload = pipelineWriteToSftp(sftp, written, body, {
              flags: overwrite || place ? "w" : "wx",
              keepSource: !place,
            });
            destroyUpload = () => {
              upload.abort();
              if (place || upload.hasOpened()) unlink();
            };

            upload.done
              .then(async () => {
                if (requestAborted) return;
                if (place) {
                  await placePart(sftp, place, {
                    overwrite,
                    uploadRoot: uploadRoot || undefined,
                    modified,
                  });
                } else await setModified(sftp, fullPath, modified);
                uploaded();
              })
              .catch((err: Error) => {
                if (!upload.hasOpened() && sudoHelps(err))
                  return uploadWithSudo();
                body.destroy();
                if (place && !requestAborted) unlink();
                if (resolved || requestAborted) return;
                resolved = true;
                if (err instanceof NameTakenError) {
                  res
                    .status(409)
                    .json({ error: "A file with this name exists" });
                  return;
                }
                ctx.log.error("SFTP write error during upload:", err);
                sendRemoteFailure(res, "Upload failed", err);
              });
          })
          .catch((err: Error) => {
            if (
              err instanceof UploadGuardError ||
              err instanceof NameTakenError
            ) {
              body.destroy();
              if (!resolved && !requestAborted) {
                resolved = true;
                if (err instanceof NameTakenError)
                  res
                    .status(409)
                    .json({ error: "A file with this name exists" });
                else res.status(400).json({ error: err.message });
              }
              return;
            }
            if (sudoHelps(err)) {
              void uploadWithSudo();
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
            body.destroy();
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
    const sessionId = queryText(req.query.sessionId);
    const remotePath = queryText(req.query.path);
    const fileName = queryText(req.query.fileName);
    const offset = parseByteOffset(queryText(req.query.offset));
    const totalSize = parseByteOffset(queryText(req.query.totalSize));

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

    const sshConn = openSession(deps, sessionId, res);
    if (!sshConn) return void req.resume();
    const fullPath = joinPath(remotePath, fileName);
    let resolved = false;
    let bytesWritten = 0;
    const uploadStartTime = Date.now();
    const uploadRoot = queryText(req.query.uploadRoot);

    let destroyUpload: (() => void) | undefined;
    res.once("close", () => {
      if (resolved || res.writableFinished) return;
      resolved = true;
      destroyUpload?.();
    });

    const flow = speedLimits.flow(userId, transferIdOf(req.query.transfer));
    res.once("close", () => flow.close());
    const size = Buffer.isBuffer(req.body) ? req.body.length : 0;

    Promise.resolve(flow.take(size, () => !resolved))
      .then(() => getLiveSessionSftp(sshConn))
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

        let withSudo = false;
        writeStream.on("error", (err: Error) => {
          const chunk: unknown = req.body;
          if (
            !opened &&
            !resolved &&
            Buffer.isBuffer(chunk) &&
            canRetryWithSudo(sshConn, err)
          ) {
            withSudo = true;
            const target = shellQuote(fullPath);
            const guard = uploadRoot
              ? buildLinkGuardCommand(uploadRoot, fullPath, "file")
              : "";
            const write =
              offset === 0
                ? `${req.query.overwrite === "false" ? "set -C; " : ""}cat > ${target}`
                : `[ "$(wc -c < ${target})" -eq ${offset} ] && cat >> ${target}`;
            sudoReceive(sshConn, guard + write, chunk, (stream) => {
              destroyUpload = () => stream.destroy();
            }).then(completeChunk, (error: Error) => {
              ctx.log.error("Chunk upload with sudo failed:", error);
              fail(500, `Upload failed: ${error.message}`);
            });
            return;
          }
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
          if (sourceEnded && !withSudo) completeChunk();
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
