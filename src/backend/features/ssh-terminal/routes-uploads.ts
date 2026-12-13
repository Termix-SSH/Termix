import { registerFileUploadRoutes } from "./routes-file-upload.js";
import { registerImageUploadRoute } from "./routes-image-upload.js";
import type { TerminalRouteDeps } from "./routes.js";
import {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
  type Router,
} from "express";
import multer from "multer";
import type { Client } from "ssh2";
import { TERMINAL_UPLOAD_MAX_BYTES } from "../../../types/ssh-terminal/terminal-upload.js";
import { createConcurrencyLimiter } from "./images/image-utils.js";
import { type ImageSftpClient } from "./images/image-storage.js";

/** Upload parsing, limits and session lookups the upload routes share. */
function createUploadKit({ log, sessionManager }: TerminalRouteDeps) {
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
  const imageUploadSequence = 0;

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

  return {
    imageUploadMiddleware,
    fileUploadMiddleware,
    imageProcessingLimiter,
    imageMultipartAdmissionLimiter,
    imageUploadSequence,
    admitUpload,
    openSessionSftp,
    findTerminalSession,
  };
}

export type UploadKit = ReturnType<typeof createUploadKit>;

export function registerUploadRoutes(
  router: Router,
  deps: TerminalRouteDeps,
  json: RequestHandler,
): void {
  const kit = createUploadKit(deps);

  registerImageUploadRoute(router, deps, json, kit);

  registerFileUploadRoutes(router, deps, json, kit);
}
