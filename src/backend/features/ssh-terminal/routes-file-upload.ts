import type { UploadKit } from "./routes-uploads.js";
import type { TerminalRouteDeps } from "./routes.js";
import { isNonEmptyString } from "../../utils/values.js";
import { getErrorMessage } from "../../utils/error-message.js";
import {
  type Request,
  type RequestHandler,
  type Response,
  type Router,
} from "express";
import { randomUUID } from "crypto";
import { readImageStorageSettings } from "./settings.js";

import {
  selectImageStorageMode,
  probeLocalImageVisibility,
  TerminalImageStorageError,
  type ImageSftpClient,
  type TerminalImageStorageErrorCode,
} from "./images/image-storage.js";
import { storeFileViaSftp } from "./images/remote-file-storage.js";

/** How the file upload route reports a storage error. */
const FILE_STORAGE_ERRORS: Partial<
  Record<
    TerminalImageStorageErrorCode,
    { status: number; code: string; error: string }
  >
> = {
  IMAGE_STORAGE_LIMIT_REACHED: {
    status: 507,
    code: "FILE_STORAGE_LIMIT_REACHED",
    error: "File storage limit reached",
  },
  IMAGE_REMOTE_QUOTA_UNAVAILABLE: {
    status: 503,
    code: "FILE_REMOTE_QUOTA_UNAVAILABLE",
    error: "File storage limits cannot be verified",
  },
  IMAGE_REMOTE_WRITE_FAILED: {
    status: 502,
    code: "FILE_REMOTE_WRITE_FAILED",
    error: "Failed to write the file to the remote host",
  },
};

export function registerFileUploadRoutes(
  router: Router,
  { ctx, log }: TerminalRouteDeps,
  json: RequestHandler,
  kit: UploadKit,
): void {
  /**
   * @openapi
   * /plugin-api/ssh-terminal/file-upload:
   *   post:
   *     summary: Upload a file into a terminal session
   *     description: Stores a file that is not an image on the terminal's host over SFTP, as /tmp/termix-files/<random id>/<name> (a .termix-files folder in the home on Windows), under the image storage expiry and limits. The name keeps only A-Z a-z 0-9 . _ - and is cut to 100 characters with the extension kept. The bytes are stored as they are. Returns the path to hand to the program. Refused when image storage is set to local.
   *     tags:
   *       - Terminal
   *     requestBody:
   *       required: true
   *       content:
   *         multipart/form-data:
   *           schema:
   *             type: object
   *             properties:
   *               file:
   *                 type: string
   *                 format: binary
   *               instanceId:
   *                 type: string
   *               clientUploadTimestamp:
   *                 type: string
   *     responses:
   *       200:
   *         description: The stored file's path.
   *       400:
   *         description: Missing file or session, or image storage is set to local.
   *       409:
   *         description: The terminal is not connected.
   *       502:
   *         description: Writing to the remote host failed.
   *       503:
   *         description: The terminal has no SSH connection to store the file on, or the storage limits cannot be checked.
   *       507:
   *         description: The storage limit was reached.
   */
  router.post(
    "/file-upload",
    kit.admitUpload("file", kit.fileUploadMiddleware),
    async (req: Request, res: Response) => {
      const userId = ctx.currentActor();
      const instanceId = req.body?.instanceId;
      if (!req.file) {
        return res.status(400).json({
          error: "File required",
          code: "FILE_MISSING",
        });
      }
      if (!isNonEmptyString(userId) || !isNonEmptyString(instanceId)) {
        return res.status(400).json({
          error: "Missing terminal session",
          code: "FILE_SESSION_MISSING",
        });
      }

      const requestId = randomUUID();
      log.info("Terminal file upload received", {
        operation: "terminal_file_upload_received",
        requestId,
        serverReceivedAt: new Date().toISOString(),
        bytes: req.file.size,
      });

      // Files are stored as they are, so they never go to the Termix
      // server's own disk: only over SFTP to the terminal's host.
      const storageSettings = await readImageStorageSettings(ctx);
      if (storageSettings.mode === "local") {
        return res.status(400).json({
          error: "Files can only be uploaded to the terminal's host over SFTP",
          code: "FILE_LOCAL_STORAGE_UNSUPPORTED",
        });
      }
      const session = kit.findTerminalSession(userId, instanceId);
      if (!session) {
        return res.status(409).json({
          error: "Terminal is not connected",
          code: "FILE_TERMINAL_NOT_CONNECTED",
        });
      }
      if (!session.sshConn) {
        return res.status(503).json({
          error: "File upload needs an SSH connection",
          code: "FILE_STORAGE_UNAVAILABLE",
        });
      }

      let remoteSftp: ImageSftpClient | undefined;
      try {
        remoteSftp = await kit.openSessionSftp(session.sshConn);
        const stored = await storeFileViaSftp(
          remoteSftp,
          req.file.buffer,
          req.file.originalname,
          {
            ttlMs: storageSettings.ttlMs,
            maxCount: storageSettings.maxCount,
            maxBytes: storageSettings.maxBytes,
          },
        );
        res.json(stored);
      } catch (error) {
        const mapped =
          error instanceof TerminalImageStorageError
            ? FILE_STORAGE_ERRORS[error.code]
            : undefined;
        const response =
          mapped ?? FILE_STORAGE_ERRORS.IMAGE_REMOTE_WRITE_FAILED!;
        log.warn("File upload storage write failed", {
          operation: "terminal_file_upload_sftp_failed",
          code: response.code,
          requestId,
          userId,
          instanceId,
          reason: getErrorMessage(
            error instanceof TerminalImageStorageError
              ? (error.cause ?? error)
              : error,
            "unknown",
          ),
        });
        return res
          .status(response.status)
          .json({ error: response.error, code: response.code });
      } finally {
        remoteSftp?.end?.();
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/ssh-terminal/image-storage/test:
   *   post:
   *     summary: Test image storage visibility (admin only)
   *     description: Reports which storage mode an upload would take for one of the caller's already-connected terminal sessions. Uses the bounded local-mapping probe only; it never opens new connections.
   *     tags:
   *       - Terminal
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               instanceId:
   *                 type: string
   *     responses:
   *       200:
   *         description: Visibility test result.
   *       400:
   *         description: Missing terminal session instanceId.
   *       403:
   *         description: Admin access required.
   *       500:
   *         description: Failed to run the test.
   */
  router.post("/image-storage/test", json, async (req, res) => {
    if (!(await ctx.rbac.has("admin.plugins.manage"))) {
      return res.status(403).json({ error: "Admin access required" });
    }
    const userId = ctx.currentActor() ?? "";
    const instanceId = req.body?.instanceId;
    if (typeof instanceId !== "string" || instanceId.trim().length === 0) {
      return res.status(400).json({
        error: "Missing terminal session",
        code: "IMAGE_SESSION_MISSING",
      });
    }

    try {
      const settings = await readImageStorageSettings(ctx);
      const session = kit.findTerminalSession(userId, instanceId);
      const remoteSftpAvailable = !!session?.sshConn;

      let localHostVisible: boolean | null = null;
      if (settings.localMappingConfigured && session?.sshConn) {
        localHostVisible = await probeLocalImageVisibility(
          session.sshConn,
          settings,
        ).catch(() => false);
      }

      const selectedMode = selectImageStorageMode(settings, {
        remoteSftpAvailable,
        ...(localHostVisible !== null ? { localHostVisible } : {}),
      });

      res.json({
        mode: settings.mode,
        connected: !!session,
        remoteSftpAvailable,
        localHostVisible,
        selectedMode,
        localMappingConfigured: settings.localMappingConfigured,
      });
    } catch (err) {
      log.error("Failed to test image storage visibility", err);
      res
        .status(500)
        .json({ error: "Failed to test image storage visibility" });
    }
  });
}
