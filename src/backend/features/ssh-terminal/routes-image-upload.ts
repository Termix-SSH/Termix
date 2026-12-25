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
import { exceedsNormalizedImageSize } from "./images/image-utils.js";
import type { NormalizedImage } from "./images/image-normalize.js";
import {
  selectImageStorageMode,
  probeLocalImageVisibility,
  storeImageLocally,
  storeImageViaSftp,
  TerminalImageStorageError,
  type ImageSftpClient,
} from "./images/image-storage.js";

export function registerImageUploadRoute(
  router: Router,
  { ctx, log }: TerminalRouteDeps,
  json: RequestHandler,
  kit: UploadKit,
): void {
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
    kit.admitUpload("image", kit.imageUploadMiddleware),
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
      const sequence = ++kit.imageUploadSequence;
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
        ? kit.findTerminalSession(userId, instanceId)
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
        releaseImageProcessingSlot = await kit.imageProcessingLimiter.acquire();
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
                remoteSftp = await kit.openSessionSftp(session!.sshConn!);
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
}
