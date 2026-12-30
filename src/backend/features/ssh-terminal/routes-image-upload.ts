import type { UploadKit } from "./upload-kit.js";
import type { TerminalRouteDeps } from "./route-deps.js";
import { isNonEmptyString } from "../../utils/values.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { type Request, type Response, type Router } from "express";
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

interface Refusal {
  status: number;
  error: string;
  code: string;
}

const SESSION_MISSING: Refusal = {
  status: 400,
  error: "Missing terminal session",
  code: "IMAGE_SESSION_MISSING",
};

/** Why the image can't be stored the chosen way, or null. */
function storageRefusal(
  mode: ReturnType<typeof selectImageStorageMode>,
  localMappingConfigured: boolean,
  instanceId: unknown,
  connected: boolean,
): Refusal | null {
  if (mode === "unavailable") {
    return {
      status: 503,
      error: "Image storage is unavailable",
      code: "IMAGE_STORAGE_UNAVAILABLE",
    };
  }
  if (mode === "local") {
    return localMappingConfigured
      ? null
      : {
          status: 503,
          error: "Local image storage is not configured",
          code: "IMAGE_LOCAL_STORAGE_NOT_CONFIGURED",
        };
  }
  if (!isNonEmptyString(instanceId)) return SESSION_MISSING;
  return connected
    ? null
    : {
        status: 409,
        error: "Terminal is not connected",
        code: "IMAGE_TERMINAL_NOT_CONNECTED",
      };
}

/** The upload as an image programs can read, or why it is not one. */
async function readImage(
  file: Express.Multer.File,
  { log }: TerminalRouteDeps,
  kit: UploadKit,
): Promise<NormalizedImage | Refusal> {
  const { normalizeImage, ImageNormalizeError } =
    await import("./images/image-normalize.js");
  let release: () => void;
  try {
    release = await kit.imageProcessingLimiter.acquire();
  } catch {
    return {
      status: 503,
      error: "Image upload capacity is temporarily exhausted",
      code: "IMAGE_UPLOAD_CAPACITY_EXCEEDED",
    };
  }
  try {
    const image = normalizeImage(file.buffer);
    if (!exceedsNormalizedImageSize(image.data.length)) return image;
    return {
      status: 413,
      error: "Image is larger than 10 MB",
      code: "IMAGE_NORMALIZED_SIZE_LIMIT",
    };
  } catch (error) {
    if (
      error instanceof ImageNormalizeError &&
      error.code === "IMAGE_FORMAT_UNSUPPORTED"
    ) {
      return {
        status: 400,
        error: "Unsupported image format",
        code: "IMAGE_FORMAT_UNSUPPORTED",
      };
    }
    log.warn("Image upload failed image decoding", {
      operation: "terminal_image_upload_decode",
      mimeType: file.mimetype,
      bytes: file.size,
      reason: getErrorMessage(error, "unknown"),
    });
    return {
      status: 400,
      error: "Invalid image data",
      code: "IMAGE_DECODE_FAILED",
    };
  } finally {
    release();
  }
}

const STORAGE_ERROR_STATUS: Partial<
  Record<TerminalImageStorageError["code"], number>
> = {
  IMAGE_STORAGE_LIMIT_REACHED: 507,
  IMAGE_REMOTE_WRITE_FAILED: 502,
  IMAGE_REMOTE_QUOTA_UNAVAILABLE: 503,
  IMAGE_LOCAL_INSPECTION_FAILED: 503,
};

/** What to answer, and to log, when storing the image failed. */
function storeFailure(error: unknown): Refusal & { log: [string, string] } {
  if (error instanceof TerminalImageStorageError) {
    const remote = error.code === "IMAGE_REMOTE_WRITE_FAILED";
    return {
      status: STORAGE_ERROR_STATUS[error.code] ?? 500,
      error: "Failed to store image",
      code: error.code,
      log: [
        "Image upload storage write failed",
        remote
          ? "terminal_image_upload_sftp_failed"
          : "terminal_image_upload_local_failed",
      ],
    };
  }
  return {
    status: 502,
    error: "Failed to write image to the remote host",
    code: "IMAGE_REMOTE_WRITE_FAILED",
    log: [
      "Image upload failed to acquire remote channel",
      "terminal_image_upload_sftp_failed",
    ],
  };
}

/** What the browser says about the upload, for the log. */
function clientFacts(body: Record<string, unknown> | undefined) {
  const { source, clientUploadTimestamp: at } = body ?? {};
  return {
    source: source === "file" || source === "clipboard" ? source : undefined,
    clientUploadTimestamp:
      typeof at === "string" && !Number.isNaN(Date.parse(at)) ? at : undefined,
  };
}

export function registerImageUploadRoute(
  router: Router,
  deps: TerminalRouteDeps,
  kit: UploadKit,
): void {
  const { ctx, log } = deps;
  const refuse = (res: Response, { status, error, code }: Refusal) =>
    res.status(status).json({ error, code });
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
        return refuse(res, {
          status: 400,
          error: "Image required",
          code: "IMAGE_FILE_MISSING",
        });
      }
      if (!isNonEmptyString(userId)) return refuse(res, SESSION_MISSING);

      log.info("Terminal image upload received", {
        operation: "terminal_image_upload_received",
        requestId: randomUUID(),
        sequence: ++kit.imageUploadSequence,
        ...clientFacts(req.body),
        serverReceivedAt: new Date().toISOString(),
        bytes: req.file.size,
      });

      const settings = await readImageStorageSettings(ctx);
      const sshConn = isNonEmptyString(instanceId)
        ? kit.findTerminalSession(userId, instanceId)?.sshConn
        : undefined;
      const localHostVisible =
        settings.localMappingConfigured && !!sshConn
          ? await probeLocalImageVisibility(sshConn, settings).catch(
              () => false,
            )
          : false;
      const mode = selectImageStorageMode(settings, {
        remoteSftpAvailable: !!sshConn,
        localHostVisible,
      });
      const refusal = storageRefusal(
        mode,
        settings.localMappingConfigured,
        instanceId,
        !!sshConn,
      );
      if (refusal) return refuse(res, refusal);

      const image = await readImage(req.file, deps, kit);
      if ("status" in image) return refuse(res, image);

      let sftp: ImageSftpClient | undefined;
      try {
        if (mode === "remote-sftp" && sshConn) {
          sftp = await kit.openSessionSftp(sshConn);
          const { ttlMs, maxCount, maxBytes } = settings;
          res.json(
            await storeImageViaSftp(sftp, image.data, {
              ttlMs,
              maxCount,
              maxBytes,
              extension: image.extension,
            }),
          );
          return;
        }
        res.json(
          await storeImageLocally(image.data, settings, image.extension),
        );
      } catch (error) {
        const failure = storeFailure(error);
        const [message, operation] = failure.log;
        const cause =
          error instanceof TerminalImageStorageError ? error.cause : null;
        log.warn(message, {
          operation,
          code: failure.code,
          userId,
          instanceId,
          reason: getErrorMessage(cause ?? error, "unknown"),
        });
        refuse(res, failure);
      } finally {
        sftp?.end?.();
      }
    },
  );
}
