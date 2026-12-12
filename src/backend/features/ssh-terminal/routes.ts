import express, {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
  type Router,
} from "express";
import { randomUUID } from "crypto";
import multer from "multer";
import type { Client } from "ssh2";
import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import { getErrorMessage, type TerminalLogger } from "./helpers.js";
import type { HistoryRepository } from "./history-repository.js";
import type { TerminalSessionManager } from "./session-manager.js";
import { toLiveRow } from "./live-list.js";
import {
  ADMIN_KEYS,
  HOST_KEYS,
  MOVABLE_USER_KEYS,
  readClientSettings,
  readImageStorageSettings,
} from "./settings.js";
import { TERMINAL_APPEARANCE_KEYS } from "../../../types/ssh-terminal/terminal-settings.js";
import { TERMINAL_UPLOAD_MAX_BYTES } from "../../../types/ssh-terminal/terminal-upload.js";
import {
  createConcurrencyLimiter,
  exceedsNormalizedImageSize,
} from "./images/image-utils.js";
import type { NormalizedImage } from "./images/image-normalize.js";
import {
  selectImageStorageMode,
  probeLocalImageVisibility,
  storeFileViaSftp,
  storeImageLocally,
  storeImageViaSftp,
  TerminalImageStorageError,
  type ImageSftpClient,
  type TerminalImageStorageErrorCode,
} from "./images/image-storage.js";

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

const WATCH_RULE_NAME_MAX = 120;
const WATCH_ALERTS_PER_MINUTE = 30;
const watchAlertTimes = new Map<string, number[]>();

/** A user's browser sends these, so a runaway rule can't flood their channels. */
function allowWatchAlert(userId: string, now = Date.now()): boolean {
  const recent = (watchAlertTimes.get(userId) ?? []).filter(
    (at) => now - at < 60_000,
  );
  const allowed = recent.length < WATCH_ALERTS_PER_MINUTE;
  if (allowed) recent.push(now);
  watchAlertTimes.set(userId, recent);
  return allowed;
}

function isNonEmptyString(val: unknown): val is string {
  return typeof val === "string" && val.trim().length > 0;
}

const SENSITIVE_COMMAND_PATTERNS = [
  /passw(or)?d/i,
  /\bsecret\b/i,
  /\btoken\b/i,
  /\bapi.?key\b/i,
  /PASS(WORD)?=/i,
  /AWS_SECRET/i,
  /mysql\b.*-p/i,
  /sudo\s+-S\b/,
  /htpasswd/i,
  /sshpass/i,
  /curl\b.*-u\s/i,
  /export\b.*(?:PASSWORD|SECRET|TOKEN|KEY)=/i,
];

export interface TerminalRouteDeps {
  ctx: PluginContext;
  log: TerminalLogger;
  sessionManager: TerminalSessionManager;
  history: HistoryRepository;
}

/**
 * The terminal's HTTP routes, on a router core mounts at
 * /plugin-api/ssh-terminal/. It is created with rawBody so multer can read
 * the upload stream; JSON routes parse their own body.
 */
export function registerTerminalRoutes(
  router: Router,
  { ctx, log, sessionManager, history }: TerminalRouteDeps,
): void {
  const json = express.json({ limit: "2mb" });

  // Browser image and file handoff for local terminal-agent workflows.
  const uploadLimits = {
    fileSize: TERMINAL_UPLOAD_MAX_BYTES,
    fields: 4,
    fieldSize: 64 * 1024,
    files: 1,
    parts: 5,
    headerPairs: 200,
  };
  const imageUpload = multer({
    storage: multer.memoryStorage(),
    limits: uploadLimits,
  });
  const imageUploadMiddleware = imageUpload.single("image");
  // A file keeps its name, so read it as UTF-8 rather than multer's latin1.
  const fileUpload = multer({
    storage: multer.memoryStorage(),
    limits: uploadLimits,
    defParamCharset: "utf8",
  });
  const fileUploadMiddleware = fileUpload.single("file");

  const imageProcessingLimiter = createConcurrencyLimiter(4, 4);
  const imageMultipartAdmissionLimiter = createConcurrencyLimiter(4, 4);
  let imageUploadSequence = 0;

  // Image and file uploads share the admission limit: at most four
  // multipart bodies are read into memory at once.
  function admitUpload(kind: "image" | "file", parse: RequestHandler) {
    const label = kind === "image" ? "Image" : "File";
    const codePrefix = kind.toUpperCase();
    return async function handleUploadMiddleware(
      req: Request,
      res: Response,
      next: NextFunction,
    ): Promise<void> {
      let releaseAdmission: (() => void) | undefined;
      try {
        releaseAdmission = await imageMultipartAdmissionLimiter.acquire();
      } catch {
        res.status(503).json({
          error: `${label} upload capacity is temporarily unavailable`,
          code: `${codePrefix}_UPLOAD_CAPACITY_EXCEEDED`,
        });
        return;
      }

      parse(req, res, (error: unknown) => {
        try {
          if (!error) {
            next();
            return;
          }
          if (error instanceof multer.MulterError) {
            log.warn(`${label} upload multipart request rejected`, {
              operation: `terminal_${kind}_upload_multipart_rejected`,
              code: error.code,
              field: error.field,
              contentType: req.headers["content-type"]?.split(";", 1)[0],
            });
            res.status(400).json({
              error: `${label} upload request rejected`,
              code: error.code,
              field: error.field,
            });
            return;
          }
          log.warn(`${label} upload multipart request malformed`, {
            operation: `terminal_${kind}_upload_multipart_invalid`,
            contentType: req.headers["content-type"]?.split(";", 1)[0],
          });
          res.status(400).json({
            error: `Malformed ${kind} upload request`,
            code: `${codePrefix}_MULTIPART_INVALID`,
          });
        } finally {
          releaseAdmission?.();
        }
      });
    };
  }

  /** An SFTP channel on the terminal's own SSH connection. */
  function openSessionSftp(sshConn: Client): Promise<ImageSftpClient> {
    return new Promise<ImageSftpClient>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        settled = true;
        reject(new Error("SFTP channel acquisition timed out"));
      }, 3_000);
      sshConn.sftp((err, sftp) => {
        if (settled) {
          sftp?.end?.();
          return;
        }
        settled = true;
        clearTimeout(timer);
        if (err) return reject(err);
        resolve(sftp);
      });
    });
  }

  function findTerminalSession(userId: string, instanceId: string) {
    return sessionManager
      .getUserSessions(userId)
      .find(
        (session) =>
          (session.attachedTabInstanceId ?? session.tabInstanceId) ===
            instanceId && session.isConnected,
      );
  }

  /**
   * @openapi
   * /plugin-api/ssh-terminal/image-upload:
   *   post:
   *     summary: Upload an image into a terminal session
   *     description: Stores an uploaded or pasted image where the terminal's programs can read it, over SFTP on the connected host or in the backend's mapped local storage, depending on the image storage settings. A PNG or JPEG of up to 16 megapixels (8 for a 16-bit PNG) is stored as an upright PNG without its metadata, or as it came when that PNG would be over the size limit; a larger PNG or JPEG, an interlaced PNG, GIF, WebP, AVIF, HEIC/HEIF, TIFF, JPEG 2000 and JPEG XL are stored as they came. A file over the size limit is refused. Returns the path to hand to the program.
   *     tags:
   *       - Terminal
   *     requestBody:
   *       required: true
   *       content:
   *         multipart/form-data:
   *           schema:
   *             type: object
   *             properties:
   *               image:
   *                 type: string
   *                 format: binary
   *               instanceId:
   *                 type: string
   *               source:
   *                 type: string
   *                 enum: [file, clipboard]
   *               clientUploadTimestamp:
   *                 type: string
   *     responses:
   *       200:
   *         description: The stored image's path.
   *       400:
   *         description: Missing or invalid image or session.
   *       409:
   *         description: The terminal is not connected.
   *       413:
   *         description: The image file is over the size limit.
   *       502:
   *         description: Writing to the remote host failed.
   *       503:
   *         description: Image storage is unavailable or upload capacity is exhausted.
   *       507:
   *         description: The image storage limit was reached.
   */
  router.post(
    "/image-upload",
    admitUpload("image", imageUploadMiddleware),
    async (req: Request, res: Response) => {
      const userId = ctx.currentActor();
      const instanceId = req.body?.instanceId;
      if (!req.file) {
        return res.status(400).json({
          error: "Image required",
          code: "IMAGE_FILE_MISSING",
        });
      }
      if (!isNonEmptyString(userId)) {
        return res.status(400).json({
          error: "Missing terminal session",
          code: "IMAGE_SESSION_MISSING",
        });
      }

      const requestId = randomUUID();
      const sequence = ++imageUploadSequence;
      const source =
        req.body?.source === "file" || req.body?.source === "clipboard"
          ? req.body.source
          : undefined;
      const clientUploadTimestamp =
        typeof req.body?.clientUploadTimestamp === "string" &&
        !Number.isNaN(Date.parse(req.body.clientUploadTimestamp))
          ? req.body.clientUploadTimestamp
          : undefined;
      const serverReceivedAt = new Date().toISOString();
      log.info("Terminal image upload received", {
        operation: "terminal_image_upload_received",
        requestId,
        sequence,
        source,
        clientUploadTimestamp,
        serverReceivedAt,
        bytes: req.file.size,
      });

      const storageSettings = await readImageStorageSettings(ctx);
      const session = isNonEmptyString(instanceId)
        ? findTerminalSession(userId, instanceId)
        : undefined;
      let localHostVisible = false;
      if (storageSettings.localMappingConfigured && session?.sshConn) {
        localHostVisible = await probeLocalImageVisibility(
          session.sshConn,
          storageSettings,
        ).catch(() => false);
      }
      const storageMode = selectImageStorageMode(storageSettings, {
        remoteSftpAvailable: !!session?.sshConn,
        localHostVisible,
      });

      if (storageMode === "unavailable") {
        return res.status(503).json({
          error: "Image storage is unavailable",
          code: "IMAGE_STORAGE_UNAVAILABLE",
        });
      }

      if (storageMode === "local" && !storageSettings.localMappingConfigured) {
        return res.status(503).json({
          error: "Local image storage is not configured",
          code: "IMAGE_LOCAL_STORAGE_NOT_CONFIGURED",
        });
      }

      if (storageMode === "remote-sftp") {
        if (!isNonEmptyString(instanceId)) {
          return res.status(400).json({
            error: "Missing terminal session",
            code: "IMAGE_SESSION_MISSING",
          });
        }
        if (!session || !session.sshConn) {
          return res.status(409).json({
            error: "Terminal is not connected",
            code: "IMAGE_TERMINAL_NOT_CONNECTED",
          });
        }
      }

      const { normalizeImage, ImageNormalizeError } =
        await import("./images/image-normalize.js");
      let normalizedImage: NormalizedImage;
      let releaseImageProcessingSlot: (() => void) | undefined;
      try {
        releaseImageProcessingSlot = await imageProcessingLimiter.acquire();
      } catch {
        return res.status(503).json({
          error: "Image upload capacity is temporarily exhausted",
          code: "IMAGE_UPLOAD_CAPACITY_EXCEEDED",
        });
      }
      try {
        normalizedImage = normalizeImage(req.file.buffer);
        if (exceedsNormalizedImageSize(normalizedImage.data.length)) {
          return res.status(413).json({
            error: "Image is larger than 10 MB",
            code: "IMAGE_NORMALIZED_SIZE_LIMIT",
          });
        }
      } catch (error) {
        if (
          error instanceof ImageNormalizeError &&
          error.code === "IMAGE_FORMAT_UNSUPPORTED"
        ) {
          return res.status(400).json({
            error: "Unsupported image format",
            code: "IMAGE_FORMAT_UNSUPPORTED",
          });
        }
        log.warn("Image upload failed image decoding", {
          operation: "terminal_image_upload_decode",
          mimeType: req.file.mimetype,
          bytes: req.file.size,
          reason: getErrorMessage(error, "unknown"),
        });
        return res.status(400).json({
          error: "Invalid image data",
          code: "IMAGE_DECODE_FAILED",
        });
      } finally {
        releaseImageProcessingSlot?.();
      }

      let remoteSftp: ImageSftpClient | undefined;
      try {
        const stored =
          storageMode === "remote-sftp"
            ? await (async () => {
                remoteSftp = await openSessionSftp(session!.sshConn!);
                return storeImageViaSftp(remoteSftp, normalizedImage.data, {
                  ttlMs: storageSettings.ttlMs,
                  maxCount: storageSettings.maxCount,
                  maxBytes: storageSettings.maxBytes,
                  extension: normalizedImage.extension,
                });
              })()
            : await storeImageLocally(
                normalizedImage.data,
                storageSettings,
                normalizedImage.extension,
              );

        res.json(stored);
      } catch (error) {
        if (error instanceof TerminalImageStorageError) {
          const status =
            error.code === "IMAGE_STORAGE_LIMIT_REACHED"
              ? 507
              : error.code === "IMAGE_REMOTE_WRITE_FAILED"
                ? 502
                : error.code === "IMAGE_REMOTE_QUOTA_UNAVAILABLE"
                  ? 503
                  : error.code === "IMAGE_LOCAL_INSPECTION_FAILED"
                    ? 503
                    : 500;
          log.warn("Image upload storage write failed", {
            operation:
              error.code === "IMAGE_REMOTE_WRITE_FAILED"
                ? "terminal_image_upload_sftp_failed"
                : "terminal_image_upload_local_failed",
            code: error.code,
            userId,
            instanceId,
            reason: getErrorMessage(error.cause ?? error, "unknown"),
          });
          return res.status(status).json({
            error: status >= 500 ? "Failed to store image" : error.message,
            code: error.code,
          });
        }
        log.warn("Image upload failed to acquire remote channel", {
          operation: "terminal_image_upload_sftp_failed",
          code: "IMAGE_REMOTE_WRITE_FAILED",
          userId,
          instanceId,
          reason: getErrorMessage(error, "unknown"),
        });
        return res.status(502).json({
          error: "Failed to write image to the remote host",
          code: "IMAGE_REMOTE_WRITE_FAILED",
        });
      } finally {
        remoteSftp?.end?.();
      }
    },
  );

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
    admitUpload("file", fileUploadMiddleware),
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
      const session = findTerminalSession(userId, instanceId);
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
        remoteSftp = await openSessionSftp(session.sshConn);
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
      const session = findTerminalSession(userId, instanceId);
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

  /**
   * @openapi
   * /plugin-api/ssh-terminal/client-settings:
   *   get:
   *     summary: Terminal settings every user's terminal needs
   *     description: The admin-set session timeout and persistence flag, whether command history is on, and the touch input tuning. Readable by any signed-in user; changing them goes through the plugin's admin settings.
   *     tags:
   *       - Terminal
   *     responses:
   *       200:
   *         description: The settings.
   *       500:
   *         description: Failed to load settings.
   */
  /**
   * @openapi
   * /plugin-api/ssh-terminal/default-appearance:
   *   get:
   *     summary: The caller's default terminal look
   *     description: Theme, font, cursor and the rest of the terminal appearance from the caller's host defaults, then the server's. Used by terminals without a host, like the local terminal.
   *     tags:
   *       - Terminal
   *     responses:
   *       200:
   *         description: Appearance values keyed by setting name.
   *       401:
   *         description: Not signed in.
   */
  router.get("/default-appearance", async (_req, res) => {
    const userId = ctx.currentActor();
    if (!userId) return res.status(401).json({ error: "Sign in first" });
    try {
      const values: Record<string, unknown> = {};
      for (const key of TERMINAL_APPEARANCE_KEYS) {
        values[key] = await ctx.settings.getHostDefault(userId, key);
      }
      res.json(values);
    } catch (err) {
      log.error("Failed to load the default terminal appearance", err);
      res.status(500).json({ error: "Failed to load settings" });
    }
  });

  /**
   * @openapi
   * /plugin-api/ssh-terminal/sessions:
   *   get:
   *     summary: List my open terminal sessions
   *     description: The caller's live SSH sessions on the server, connected or detached.
   *     tags:
   *       - Terminal
   *     responses:
   *       200:
   *         description: The open sessions, newest first.
   *       401:
   *         description: Not signed in.
   */
  router.get("/sessions", (_req, res) => {
    const userId = ctx.currentActor();
    if (!userId) return res.status(401).json({ error: "Sign in first" });
    const rows = sessionManager
      .getUserSessions(userId)
      .map(toLiveRow)
      .sort((a, b) => b.createdAt - a.createdAt);
    res.json(rows);
  });

  router.get("/client-settings", async (_req, res) => {
    try {
      res.json(await readClientSettings(ctx));
    } catch (err) {
      log.error("Failed to load terminal client settings", err);
      res.status(500).json({ error: "Failed to load settings" });
    }
  });

  /**
   * @openapi
   * /plugin-api/ssh-terminal/user-settings:
   *   put:
   *     summary: Save some of the caller's terminal settings
   *     description: Writes the caller's command autocomplete and clipboard settings. The terminal uses it once, to move values a browser kept locally.
   *     tags:
   *       - Terminal
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               commandAutocomplete:
   *                 type: boolean
   *               rightClickAction:
   *                 type: string
   *                 enum: [copyPaste, menu, native]
   *               ctrlVPaste:
   *                 type: boolean
   *               copyOnSelect:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Saved.
   *       400:
   *         description: A value the setting does not accept.
   */
  router.put("/user-settings", json, async (req, res) => {
    const userId = ctx.currentActor();
    if (!userId) return res.status(401).json({ error: "Sign in first" });
    const body = (req.body ?? {}) as Record<string, unknown>;
    try {
      for (const key of MOVABLE_USER_KEYS) {
        if (body[key] !== undefined) {
          await ctx.settings.setUser(userId, key, body[key]);
        }
      }
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err, "Invalid setting") });
    }
  });

  /**
   * @openapi
   * /plugin-api/ssh-terminal/watch-alert:
   *   post:
   *     summary: Send the caller an alert for a watch rule that fired
   *     description: Sends a notification naming the rule and the host, through the caller's alert channels. Terminal output is never part of it. Needs connect access to the host and allows a limited number of alerts a minute.
   *     tags:
   *       - Terminal
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               hostId:
   *                 type: integer
   *               rule:
   *                 type: string
   *     responses:
   *       200:
   *         description: Sent.
   *       400:
   *         description: Invalid host or rule name.
   *       401:
   *         description: Not signed in.
   *       403:
   *         description: No connect access to the host.
   *       429:
   *         description: Too many alerts this minute.
   */
  router.post("/watch-alert", json, async (req, res) => {
    const userId = ctx.currentActor();
    if (!userId) return res.status(401).json({ error: "Sign in first" });
    const { hostId, rule } = (req.body ?? {}) as {
      hostId?: unknown;
      rule?: unknown;
    };
    if (
      !Number.isInteger(hostId) ||
      typeof rule !== "string" ||
      !rule.trim() ||
      rule.length > WATCH_RULE_NAME_MAX
    ) {
      return res.status(400).json({ error: "Invalid host or rule" });
    }
    try {
      const id = hostId as number;
      const access = await ctx.hosts.checkAccess(id, "connect");
      if (!access.hasAccess) {
        return res.status(403).json({ error: "Access denied to host" });
      }
      if (!allowWatchAlert(userId)) {
        return res.status(429).json({ error: "Too many alerts" });
      }
      const host = await ctx.hosts.get(id).catch(() => null);
      const hostName = host?.name || host?.ip || `#${id}`;
      await ctx.notify.send({
        title: `${rule} on ${hostName}`,
        severity: "info",
        category: "ssh-terminal.watch_rule",
        audience: { userId },
        dedupeKey: `ssh-terminal:watch:${id}:${rule}`,
        context: { hostId: id, hostName },
      });
      res.json({ success: true });
    } catch (err) {
      log.error("Failed to send a watch alert", err);
      res.status(500).json({ error: "Failed to send the alert" });
    }
  });

  /**
   * @openapi
   * /plugin-api/ssh-terminal/hosts/{hostId}/auto-tmux:
   *   put:
   *     summary: Turn auto tmux on or off for a host
   *     description: Sets the host's autoTmux terminal setting. Used by the "enable Auto-Tmux" action shown when a persisted session expires. Needs edit access to the host.
   *     tags:
   *       - Terminal
   *     parameters:
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               enabled:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Saved.
   *       400:
   *         description: Invalid host id or value.
   *       403:
   *         description: No edit access to the host.
   */
  router.put("/hosts/:hostId/auto-tmux", json, async (req, res) => {
    const hostId = Number(req.params.hostId);
    const enabled = (req.body ?? {}).enabled;
    if (!Number.isInteger(hostId) || typeof enabled !== "boolean") {
      return res.status(400).json({ error: "Invalid host or value" });
    }
    try {
      const access = await ctx.hosts.checkAccess(hostId, "edit");
      if (!access.hasAccess) {
        return res.status(403).json({ error: "Access denied to host" });
      }
      await ctx.settings.setHost(hostId, HOST_KEYS.autoTmux, enabled);
      res.json({ success: true, autoTmux: enabled });
    } catch (err) {
      log.error("Failed to update auto tmux", err);
      res.status(500).json({ error: "Failed to update auto tmux" });
    }
  });

  /**
   * @openapi
   * /plugin-api/ssh-terminal/command-history:
   *   post:
   *     summary: Save command to history
   *     description: Saves a command to the caller's history for a host. Commands that look like they carry a secret, and anything while command history is off globally or for the host, are acknowledged but not stored.
   *     tags:
   *       - Terminal
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               hostId:
   *                 type: integer
   *               command:
   *                 type: string
   *     responses:
   *       201:
   *         description: Command saved, or skipped on purpose.
   *       400:
   *         description: Missing required parameters.
   *       500:
   *         description: Failed to save command.
   */
  router.post("/command-history", json, async (req, res) => {
    const userId = ctx.currentActor();
    const { hostId, command } = req.body ?? {};

    if (!isNonEmptyString(userId) || !hostId || !isNonEmptyString(command)) {
      log.warn("Invalid command history save request", {
        operation: "command_history_save",
        userId,
        hasHostId: !!hostId,
        hasCommand: !!command,
      });
      return res.status(400).json({ error: "Missing required parameters" });
    }

    const hostIdNum = Number(hostId);
    if (!Number.isInteger(hostIdNum)) {
      return res.status(400).json({ error: "Invalid host" });
    }
    const trimmedCommand = command.trim();
    const skipped = {
      id: 0,
      userId,
      hostId: hostIdNum,
      command: trimmedCommand,
      executedAt: new Date().toISOString(),
    };

    if (SENSITIVE_COMMAND_PATTERNS.some((p) => p.test(trimmedCommand))) {
      return res.status(201).json(skipped);
    }
    if ((await ctx.settings.get(ADMIN_KEYS.commandHistoryEnabled)) === false) {
      return res.status(201).json(skipped);
    }
    if (
      (await ctx.settings.getHost(
        hostIdNum,
        HOST_KEYS.enableCommandHistory,
      )) === false
    ) {
      return res.status(201).json(skipped);
    }

    try {
      const access = await ctx.hosts.checkAccess(hostIdNum, "connect");
      if (!access.hasAccess) {
        return res.status(404).json({ error: "Host not found" });
      }
      const executedAt = new Date().toISOString();
      await history.create(userId, hostIdNum, trimmedCommand, executedAt);
      res.status(201).json({
        userId,
        hostId: hostIdNum,
        command: trimmedCommand,
        executedAt,
      });
    } catch (err) {
      log.error("Failed to save command to history", err);
      res.status(500).json({ error: "Failed to save command" });
    }
  });

  /**
   * @openapi
   * /plugin-api/ssh-terminal/command-history/{hostId}:
   *   get:
   *     summary: Get command history
   *     description: The caller's distinct commands on a host, most recently used first, for autocomplete.
   *     tags:
   *       - Terminal
   *     parameters:
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: A list of commands.
   *       400:
   *         description: Invalid request parameters.
   *       500:
   *         description: Failed to fetch history.
   */
  router.get("/command-history/:hostId", async (req, res) => {
    const userId = ctx.currentActor();
    const hostIdNum = parseInt(String(req.params.hostId), 10);

    if (!isNonEmptyString(userId) || isNaN(hostIdNum)) {
      log.warn("Invalid command history fetch request", {
        userId,
        hostId: hostIdNum,
      });
      return res.status(400).json({ error: "Invalid request parameters" });
    }

    try {
      res.json(await history.listUniqueCommandsForHost(userId, hostIdNum));
    } catch (err) {
      log.error("Failed to fetch command history", err);
      res.status(500).json({
        error: "Failed to fetch history",
      });
    }
  });

  /**
   * @openapi
   * /plugin-api/ssh-terminal/command-history/{hostId}/recent:
   *   get:
   *     summary: Get recent command history
   *     description: The caller's commands on a host, newest first, duplicates included. Needs hosts.view.
   *     tags:
   *       - Terminal
   *     parameters:
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: A list of commands.
   *       400:
   *         description: Invalid host id.
   *       403:
   *         description: Missing the hosts.view permission.
   *       500:
   *         description: Failed to fetch command history.
   */
  router.get("/command-history/:hostId/recent", async (req, res) => {
    if (!(await ctx.rbac.has("hosts.view"))) {
      return res.status(403).json({ error: "Insufficient permissions" });
    }
    const userId = ctx.currentActor();
    const hostIdNum = parseInt(String(req.params.hostId), 10);
    if (!isNonEmptyString(userId) || !hostIdNum) {
      return res.status(400).json({ error: "Invalid userId or hostId" });
    }
    try {
      const rows = await history.listCommandsForHost(userId, hostIdNum);
      res.json(rows.map((row) => row.command));
    } catch (err) {
      log.error("Failed to fetch command history from database", err, {
        operation: "command_history_fetch",
        hostId: hostIdNum,
      });
      res.status(500).json({ error: "Failed to fetch command history" });
    }
  });

  /**
   * @openapi
   * /plugin-api/ssh-terminal/command-history/delete:
   *   post:
   *     summary: Delete a specific command from history
   *     description: Deletes one command from the caller's history for a host.
   *     tags:
   *       - Terminal
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               hostId:
   *                 type: integer
   *               command:
   *                 type: string
   *     responses:
   *       200:
   *         description: Command deleted successfully.
   *       400:
   *         description: Missing required parameters.
   *       500:
   *         description: Failed to delete command.
   */
  router.post("/command-history/delete", json, async (req, res) => {
    const userId = ctx.currentActor();
    const { hostId, command } = req.body ?? {};

    if (!isNonEmptyString(userId) || !hostId || !isNonEmptyString(command)) {
      log.warn("Invalid command delete request", {
        operation: "command_history_delete",
        userId,
        hasHostId: !!hostId,
        hasCommand: !!command,
      });
      return res.status(400).json({ error: "Missing required parameters" });
    }

    try {
      await history.deleteCommandForHost(
        userId,
        parseInt(hostId, 10),
        command.trim(),
      );
      res.json({ success: true });
    } catch (err) {
      log.error("Failed to delete command from history", err);
      res.status(500).json({
        error: "Failed to delete command",
      });
    }
  });

  /**
   * @openapi
   * /plugin-api/ssh-terminal/command-history/{hostId}:
   *   delete:
   *     summary: Clear command history
   *     description: Clears the caller's whole command history for a host.
   *     tags:
   *       - Terminal
   *     parameters:
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Command history cleared successfully.
   *       400:
   *         description: Invalid request.
   *       500:
   *         description: Failed to clear history.
   */
  router.delete("/command-history/:hostId", async (req, res) => {
    const userId = ctx.currentActor();
    const hostIdNum = parseInt(String(req.params.hostId), 10);

    if (!isNonEmptyString(userId) || isNaN(hostIdNum)) {
      log.warn("Invalid command history clear request");
      return res.status(400).json({ error: "Invalid request" });
    }

    try {
      await history.deleteByUserAndHost(userId, hostIdNum);
      log.info("Terminal history cleared", {
        operation: "terminal_history_clear",
        userId,
        hostId: hostIdNum,
      });
      res.json({ success: true });
    } catch (err) {
      log.error("Failed to clear command history", err);
      res.status(500).json({
        error: "Failed to clear history",
      });
    }
  });
}
