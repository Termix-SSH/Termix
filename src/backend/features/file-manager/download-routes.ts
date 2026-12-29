import type { Express, Request, Response } from "express";
import { isPermissionDenied } from "./command-download.js";
import { trackDownload } from "./download-job.js";
import { sendRemoteFailure } from "./error-message.js";
import {
  NotDownloadableError,
  readWhole,
  sendOverSftp,
  sendWithCat,
} from "./file-download.js";
import { openSession, type SessionDeps } from "./open-session.js";
import { getSessionSftp } from "./session.js";
import { speedLimits, transferIdOf } from "./speed-limit.js";
import { getMimeType } from "./utils.js";

const NOT_OPEN = "SSH session not found or not connected";

/** RFC 6266: an ASCII fallback plus the real name as UTF-8. */
export function contentDisposition(fileName: string): string {
  const fallback = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_") || "download";
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export function registerFileDownloadRoutes(
  app: Express,
  deps: SessionDeps & { scheduleSessionCleanup: (sessionId: string) => void },
): void {
  const { ctx, scheduleSessionCleanup } = deps;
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
   *         description: Missing required parameters or a file over 256 MB.
   *       404:
   *         description: The file does not exist.
   *       500:
   *         description: Failed to download file.
   */
  app.post("/downloadFile", async (req, res) => {
    const { sessionId, path } = req.body ?? {};
    if (!sessionId || typeof path !== "string" || !path) {
      return res.status(400).json({ error: "Missing download parameters" });
    }
    const session = openSession(deps, sessionId, res, NOT_OPEN);
    if (!session) return;
    scheduleSessionCleanup(sessionId);

    const flow = speedLimits.flow(
      ctx.currentActor()!,
      transferIdOf(req.body.transfer),
    );
    session.activeOperations++;
    try {
      const data = await readWhole({ ctx, session, path, flow });
      const fileName = path.split("/").pop() || "download";
      ctx.log.info(
        `File download completed: ${sessionId} (${path}, bytes=${data.length})`,
      );
      res.json({
        content: data.toString("base64"),
        fileName,
        size: data.length,
        mimeType: getMimeType(fileName),
        path,
      });
    } catch (error) {
      if (error instanceof NotDownloadableError)
        return res.status(400).json({ error: error.message });
      ctx.log.error("File download failed:", error as Error);
      sendRemoteFailure(res, "Failed to download file", error);
    } finally {
      flow.close();
      session.activeOperations--;
    }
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
    const { sessionId, path } =
      (req.method === "GET" ? req.query : req.body) ?? {};
    if (typeof sessionId !== "string" || typeof path !== "string" || !path) {
      return res.status(400).json({ error: "Missing download parameters" });
    }
    const session = openSession(deps, sessionId, res, NOT_OPEN);
    if (!session) return;

    const userId = ctx.currentActor()!;
    const fileName = path.split("/").pop() || "download";
    const flow = speedLimits.flow(
      userId,
      trackDownload(req, res, {
        userId,
        name: fileName,
        hostId: session.hostId,
      }),
    );
    session.activeOperations++;
    res.once("close", () => {
      flow.close();
      session.activeOperations--;
    });

    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", contentDisposition(fileName));
    const download = { ctx, session, path, flow };
    if (session.scpLegacy) sendWithCat(download, res);
    else await sendOverSftp(download, res, req.headers?.range);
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
    const sshConn = openSession(deps, sessionId, res, NOT_OPEN);
    if (!sshConn) return;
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
