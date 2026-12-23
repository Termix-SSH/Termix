import type { Express, Request, Response } from "express";
import { getMimeType } from "./utils.js";
import { createDownloadStream } from "./download-stream.js";
import { isPermissionDenied, pipeCommandDownload } from "./command-download.js";
import { trackDownload } from "./download-job.js";
import { speedLimits } from "./speed-limit.js";
import type { SFTPWrapper } from "ssh2";
import {
  execChannel,
  getSessionSftp,
  openDedicatedSftp,
  type SSHSession,
} from "./session.js";
import { sendRemoteFailure } from "./error-message.js";
import { escapeSingleQuoted } from "../../../types/shell-quote.js";
import type { FeatureContext } from "../types.js";

/**
 * How long a cancelled download waits for the server to confirm the file
 * close before ending its channel. Some servers answer CLOSE only after
 * reading the rest of the file, minutes later for a large one.
 */
const CANCELLED_CLOSE_GRACE_MS = 2000;
/** Files below this size are read over the session's shared download channel. */
const DEDICATED_CHANNEL_MIN_BYTES = 8 * 1024 * 1024;

/**
 * One long-lived SFTP channel per session for small downloads. Opening a
 * channel per file costs a round trip or more and servers cap them (~10), so
 * batch downloads of small files were bound by that. It is separate from
 * session.sftp, so a stalled download does not queue browsing behind it on
 * the channel (the SSH connection itself is still shared).
 */
const bulkChannels = new WeakMap<SSHSession, Promise<SFTPWrapper>>();

/** RFC 6266: an ASCII fallback plus the real name as UTF-8. */
export function contentDisposition(fileName: string): string {
  const fallback = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_") || "download";
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function evictBulkChannel(
  session: SSHSession,
  channel: Promise<SFTPWrapper> | undefined,
) {
  // Only the cached channel may be dropped, never a newer replacement.
  if (channel && bulkChannels.get(session) === channel)
    bulkChannels.delete(session);
}

function getBulkChannel(session: SSHSession): Promise<SFTPWrapper> {
  let channel = bulkChannels.get(session);
  if (!channel) {
    const opened: Promise<SFTPWrapper> = openDedicatedSftp(session).then(
      (sftp) => {
        sftp.once("close", () => evictBulkChannel(session, opened));
        return sftp;
      },
    );
    channel = opened;
    bulkChannels.set(session, opened);
    // A failed open must not be cached.
    opened.catch(() => evictBulkChannel(session, opened));
  }
  return channel;
}

/**
 * Ends a stalled download channel and uncaches it right away (so the next
 * download opens a fresh one) unless a newer channel already replaced it.
 */
function discardBulkChannel(
  session: SSHSession,
  channel: Promise<SFTPWrapper> | undefined,
  sftp: SFTPWrapper,
) {
  evictBulkChannel(session, channel);
  sftp.end();
}

type FileDownloadRoutesDeps = {
  ctx: FeatureContext;
  sshSessions: Record<string, SSHSession>;
  scheduleSessionCleanup: (sessionId: string) => void;
  verifySessionOwnership: (session: SSHSession, userId: string) => boolean;
};

/**
 * Reads an open ended `Range: bytes=N-` header. Null means no range (send it all),
 * "invalid" means the start is past the end.
 */
function parseRangeStart(
  header: string | undefined,
  size: number,
): number | null | "invalid" {
  if (!header) return null;
  const match = /^bytes=(\d+)-$/.exec(header.trim());
  if (!match) return null;
  const start = Number(match[1]);
  if (!Number.isSafeInteger(start)) return "invalid";
  if (start === 0) return null;
  return start < size ? start : "invalid";
}

function downloadViaExec(
  session: SSHSession,
  filePath: string,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const escaped = escapeSingleQuoted(filePath);
    execChannel(session, `cat '${escaped}'`, (err, stream) => {
      if (err) return reject(err);
      const chunks: Buffer[] = [];
      let stderr = "";
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      stream.on("close", (code: number) => {
        if (code !== 0) {
          return reject(
            new Error(stderr.trim() || `cat exited with code ${code}`),
          );
        }
        resolve(Buffer.concat(chunks));
      });
      stream.on("error", reject);
    });
  });
}

export function registerFileDownloadRoutes(
  app: Express,
  {
    ctx,
    sshSessions,
    scheduleSessionCleanup,
    verifySessionOwnership,
  }: FileDownloadRoutesDeps,
): void {
  /**
   * @openapi
   * /plugin-api/file-manager/downloadFile:
   *   post:
   *     summary: Download a file
   *     description: Downloads a file from the remote host. Uses SCP legacy mode (cat over exec) when the host has scpLegacy enabled, otherwise uses SFTP.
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
   *               hostId:
   *                 type: integer
   *               userId:
   *                 type: string
   *     responses:
   *       200:
   *         description: The file content.
   *       400:
   *         description: Missing required parameters or file too large.
   *       500:
   *         description: Failed to download file.
   */
  app.post("/downloadFile", async (req, res) => {
    const { sessionId, path: filePath, hostId } = req.body;
    const userId = ctx.currentActor()!;
    const downloadStartTime = Date.now();

    if (!sessionId || !filePath) {
      ctx.log.warn(
        `Missing download parameters: ${sessionId} (hasFilePath=${!!filePath})`,
      );
      return res.status(400).json({ error: "Missing download parameters" });
    }

    ctx.log.info(`File download started: ${sessionId} (${filePath})`);

    const sshConn = sshSessions[sessionId];
    if (!sshConn || !sshConn.isConnected) {
      ctx.log.warn(
        `SSH session not found or not connected for download: ${sessionId} (isConnected=${sshConn?.isConnected})`,
      );
      return res
        .status(400)
        .json({ error: "SSH session not found or not connected" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    sshConn.lastActive = Date.now();
    scheduleSessionCleanup(sessionId);

    if (sshConn.scpLegacy) {
      ctx.log.info(
        `Downloading file via legacy exec/cat (SCP legacy mode): ${sessionId} (${filePath})`,
      );

      try {
        const data = await downloadViaExec(sshConn, filePath);
        const fileName = filePath.split("/").pop() || "download";
        ctx.log.info(
          `File download completed (legacy mode): ${sessionId} (${filePath}, hostId=${hostId}, bytes=${data.length}, duration=${Date.now() - downloadStartTime}ms)`,
        );
        return res.json({
          content: data.toString("base64"),
          fileName,
          size: data.length,
          mimeType: getMimeType(fileName),
          path: filePath,
        });
      } catch (err) {
        ctx.log.error("Legacy exec/cat download failed:", err as Error);
        return sendRemoteFailure(res, "Failed to download file", err);
      }
    }

    ctx.log.info(
      `Opening SFTP channel for downloadFile: ${sessionId} (${filePath})`,
    );

    getSessionSftp(sshConn)
      .then((sftp) => {
        sftp.stat(filePath, (statErr, stats) => {
          if (statErr) {
            ctx.log.error("File stat failed for download:", statErr);
            return sendRemoteFailure(res, "Cannot access file", statErr);
          }

          if (!stats.isFile()) {
            ctx.log.warn(
              `Attempted to download non-file: ${sessionId} (${filePath}, isFile=${stats.isFile()}, isDirectory=${stats.isDirectory()})`,
            );
            return res
              .status(400)
              .json({ error: "Cannot download directories or special files" });
          }

          const MAX_FILE_SIZE = 5 * 1024 * 1024 * 1024;
          if (stats.size > MAX_FILE_SIZE) {
            ctx.log.warn(
              `File too large for download: ${sessionId} (${filePath}, fileSize=${stats.size}, maxSize=${MAX_FILE_SIZE})`,
            );
            return res.status(400).json({
              error: `File too large. Maximum size is ${MAX_FILE_SIZE / 1024 / 1024}MB, file is ${(stats.size / 1024 / 1024).toFixed(2)}MB`,
            });
          }

          sftp.readFile(filePath, (readErr, data) => {
            if (readErr) {
              ctx.log.error("File read failed for download:", readErr);
              return sendRemoteFailure(res, "Failed to read file", readErr);
            }

            const base64Content = data.toString("base64");
            const fileName = filePath.split("/").pop() || "download";
            ctx.log.info(
              `File download completed: ${sessionId} (${filePath}, hostId=${hostId}, bytes=${stats.size}, duration=${Date.now() - downloadStartTime}ms)`,
            );

            res.json({
              content: base64Content,
              fileName: fileName,
              size: stats.size,
              mimeType: getMimeType(fileName),
              path: filePath,
            });
          });
        });
      })
      .catch((err) => {
        ctx.log.error("SFTP connection failed for download:", err);
        return res.status(500).json({ error: "SFTP connection failed" });
      });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/downloadFileStream:
   *   post:
   *     summary: Stream-download a file
   *     description: Downloads a file as a binary stream. Uses SCP legacy mode (cat over exec) when the host has scpLegacy enabled, otherwise uses SFTP. Over SFTP an open ended Range header (bytes=N-) resumes from byte N with a 206; SCP legacy mode always sends the whole file.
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
   *     responses:
   *       200:
   *         description: Binary file stream.
   *       206:
   *         description: The rest of the file from the requested Range start.
   *       400:
   *         description: Missing required parameters.
   *       416:
   *         description: The Range start is past the end of the file.
   *       500:
   *         description: Download failed.
   *   get:
   *     summary: Stream-download a file from a link
   *     description: The same download with sessionId and path in the query, so the browser can save it straight from the server.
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
   *         description: Binary file stream.
   *       400:
   *         description: Missing required parameters.
   *       500:
   *         description: Download failed.
   */
  const streamDownload = async (req: Request, res: Response) => {
    // GET is the link the browser downloads from directly.
    const params = (req.method === "GET" ? req.query : req.body) ?? {};
    const sessionId =
      typeof params.sessionId === "string" ? params.sessionId : undefined;
    const filePath = typeof params.path === "string" ? params.path : undefined;
    const userId = ctx.currentActor()!;

    if (!sessionId || !filePath) {
      return res.status(400).json({ error: "Missing download parameters" });
    }

    const sshConn = sshSessions[sessionId];
    if (!sshConn?.isConnected) {
      return res
        .status(400)
        .json({ error: "SSH session not found or not connected" });
    }
    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    sshConn.lastActive = Date.now();
    const fileName = filePath.split("/").pop() || "download";
    const flow = speedLimits.flow(
      userId,
      trackDownload(req, res, {
        userId,
        name: fileName,
        hostId: sshConn.hostId,
      }),
    );
    res.once("close", () => flow.close());

    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", contentDisposition(fileName));

    if (sshConn.scpLegacy) {
      ctx.log.info(
        `Streaming file via legacy exec/cat (SCP legacy mode): ${sessionId} (${filePath})`,
      );

      const escaped = escapeSingleQuoted(filePath);
      execChannel(sshConn, `cat -- '${escaped}'`, (err, stream) => {
        if (err) {
          if (!res.headersSent) {
            sendRemoteFailure(res, "Download failed", err);
          }
          return;
        }
        pipeCommandDownload(stream, res, { flow });
      });
      return;
    }

    // A file only root can read: cat it through sudo when the session has a
    // sudo password, else tell the browser to ask for one.
    const downloadWithSudo = (): void => {
      res.removeHeader("Content-Length");
      res.removeHeader("Content-Range");
      res.removeHeader("Accept-Ranges");
      res.status(200);
      if (!sshConn.sudoPassword) {
        res.status(403).json({ error: "Permission denied", needsSudo: true });
        return;
      }
      const escaped = escapeSingleQuoted(filePath);
      execChannel(
        sshConn,
        `sudo -S -p '' cat -- '${escaped}'`,
        (err, stream) => {
          if (err) {
            if (!res.headersSent)
              sendRemoteFailure(res, "Download failed", err);
            return;
          }
          // stdin, not argv: keeps the password out of the process list
          pipeCommandDownload(stream, res, {
            stdin: `${sshConn.sudoPassword}\n`,
            flow,
          });
        },
      );
    };

    // Small files share one download channel (see getBulkChannel). Big files
    // get their own so a server stalling on one (e.g. on the CLOSE of a
    // cancelled file) cannot hold up the small ones. Normally neither uses
    // session.sftp, which stays free for browsing; it is only the fallback
    // when no download channel can be opened.
    // Only a dedicated channel has something to release; a shared download
    // channel outlives the request, so for those this stays a no-op.
    let release = () => {};
    let bulk: SFTPWrapper | undefined;
    let bulkPromise: Promise<SFTPWrapper> | undefined;
    try {
      let sftp: SFTPWrapper;
      try {
        bulkPromise = getBulkChannel(sshConn);
        bulk = await bulkPromise;
        sftp = bulk;
      } catch (err) {
        ctx.log.warn(
          `Could not open a download SFTP channel, using the session's: ${sessionId} (${(err as Error).message})`,
        );
        sftp = await getSessionSftp(sshConn);
      }

      const stats = await new Promise<{ size: number; isFile: () => boolean }>(
        (resolve, reject) => {
          sftp.stat(filePath, (err, s) => (err ? reject(err) : resolve(s)));
        },
      );

      if (!stats.isFile()) {
        return res.status(400).json({ error: "Cannot download directories" });
      }

      const start = parseRangeStart(req.headers?.range, stats.size);
      if (start === "invalid") {
        res.setHeader("Content-Range", `bytes */${stats.size}`);
        return res.status(416).json({ error: "Range not satisfiable" });
      }

      if (stats.size >= DEDICATED_CHANNEL_MIN_BYTES && !res.destroyed) {
        try {
          const dedicated = await openDedicatedSftp(sshConn);
          sftp = dedicated;
          bulk = undefined;
          let released = false;
          release = () => {
            if (released) return;
            released = true;
            dedicated.end();
          };
        } catch (err) {
          ctx.log.warn(
            `Could not open a download SFTP channel, using the session's: ${sessionId} (${(err as Error).message})`,
          );
        }
      }

      res.setHeader("Accept-Ranges", "bytes");
      if (start) {
        res.status(206);
        res.setHeader(
          "Content-Range",
          `bytes ${start}-${stats.size - 1}/${stats.size}`,
        );
      }
      res.setHeader("Content-Length", String(stats.size - (start ?? 0)));

      if (res.destroyed) {
        release();
        return;
      }
      const readStream = createDownloadStream(
        sftp,
        filePath,
        stats.size,
        start ?? 0,
      );
      readStream.on("close", release);
      res.on("close", () => {
        readStream.destroy();
        setTimeout(() => {
          release();
          // `closed` is true once the stream finished, so a normal download
          // never gets here. Still open: the server is not answering this
          // cancelled file, so retire the shared channel rather than let it jam.
          if (bulk && !readStream.closed)
            discardBulkChannel(sshConn, bulkPromise, bulk);
        }, CANCELLED_CLOSE_GRACE_MS).unref();
      });
      readStream.on("error", (err) => {
        if (!res.headersSent && isPermissionDenied(err)) {
          release();
          downloadWithSudo();
          return;
        }
        if (!res.headersSent) {
          res.removeHeader("Content-Length");
          sendRemoteFailure(res, "Download failed", err);
        } else {
          res.destroy();
        }
      });
      const slowed = flow.through(readStream);
      res.on("close", () => slowed.destroy());
      slowed.on("error", () => {});
      slowed.pipe(res);
    } catch (err) {
      release();
      if (!res.headersSent && isPermissionDenied(err)) {
        downloadWithSudo();
        return;
      }
      if (!res.headersSent) {
        sendRemoteFailure(res, "Download failed", err);
      }
    }
  };

  app.post("/downloadFileStream", streamDownload);

  /**
   * @openapi
   * /plugin-api/file-manager/downloadCheck:
   *   post:
   *     summary: Check a file can be downloaded
   *     description: Opens the file for reading and closes it again, so the browser knows to ask for a sudo password before it starts a download link.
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
   *     responses:
   *       200:
   *         description: The file can be read.
   *       400:
   *         description: Missing parameters, no session or the file can't be opened.
   *       403:
   *         description: Permission denied; needsSudo is true.
   */
  app.post("/downloadCheck", async (req, res) => {
    const { sessionId, path: filePath } = req.body ?? {};
    if (typeof sessionId !== "string" || typeof filePath !== "string") {
      return res.status(400).json({ error: "Missing download parameters" });
    }
    const sshConn = sshSessions[sessionId];
    if (!sshConn?.isConnected) {
      return res
        .status(400)
        .json({ error: "SSH session not found or not connected" });
    }
    if (!verifySessionOwnership(sshConn, ctx.currentActor()!)) {
      return res.status(403).json({ error: "Session access denied" });
    }
    // Both read through a command that handles this itself.
    if (sshConn.scpLegacy || sshConn.sudoPassword) {
      return res.json({ ok: true });
    }
    try {
      const sftp = await getSessionSftp(sshConn);
      await new Promise<void>((resolve, reject) =>
        sftp.open(filePath, "r", (err, handle) => {
          if (err) return reject(err);
          sftp.close(handle, () => resolve());
        }),
      );
      res.json({ ok: true });
    } catch (err) {
      if (isPermissionDenied(err)) {
        return res
          .status(403)
          .json({ error: "Permission denied", needsSudo: true });
      }
      res.status(400).json({ error: (err as Error).message });
    }
  });
  app.get("/downloadFileStream", streamDownload);
}
