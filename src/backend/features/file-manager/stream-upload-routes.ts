import type { Express, Request, Response } from "express";
import {
  receiveUpload,
  type StreamedFile,
} from "../../http/streamed-upload.js";
import { sendRemoteFailure } from "./error-message.js";
import { joinPath, openSession, type SessionDeps } from "./open-session.js";
import { SaveRefusedError, sendSaveFailure } from "./save-file.js";
import { SessionLostError } from "./session.js";
import { speedLimits, transferIdOf } from "./speed-limit.js";
import { uploadStream, UploadStoppedError } from "./stream-upload.js";
import { UploadGuardError } from "./upload-guard.js";
import { NameTakenError } from "./upload-parts.js";

/** Answers an upload that failed. */
export function sendUploadFailure(res: Response, error: unknown): void {
  if (res.headersSent || error instanceof UploadStoppedError) return;
  if (error instanceof UploadGuardError)
    res.status(400).json({ error: error.message });
  else if (error instanceof NameTakenError)
    res.status(409).json({ error: "A file with this name exists" });
  else if (error instanceof SessionLostError)
    res.status(400).json({ error: error.message, disconnected: true });
  else if (error instanceof SaveRefusedError)
    sendSaveFailure(res, "Upload failed", error);
  else sendRemoteFailure(res, "Upload failed", error);
}

/** Aborts once the client is gone before it got its answer. */
export function goneSignal(req: Request, res: Response): AbortSignal {
  const gone = new AbortController();
  const stop = () => gone.abort();
  req.once("aborted", stop);
  req.once("error", stop);
  req.once("close", () => {
    if (!req.complete) stop();
  });
  res.once("close", () => {
    if (!res.writableFinished) stop();
  });
  return gone.signal;
}

/** Uploads sent whole, as a multipart form. */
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
   *     description: Uploads a file to the remote host by streaming multipart form data to it. A file with the same name stays as it was until the new one is complete.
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
   *       409:
   *         description: A file with this name exists and overwrite is false.
   *       422:
   *         description: The host refused it, the answer says why.
   *       500:
   *         description: Failed to upload file.
   */
  app.post("/uploadFileStream", (req: Request, res: Response) => {
    const userId = ctx.currentActor()!;
    if (!req.headers["content-type"]?.includes("multipart/form-data")) {
      return res
        .status(400)
        .json({ error: "Expected multipart/form-data request" });
    }
    const signal = goneSignal(req, res);
    let handled = false;

    const onFile = (
      { name, stream }: StreamedFile,
      field: (name: string) => string,
    ) => {
      // One file per request.
      if (handled) return void stream.resume();
      handled = true;
      const sessionId = field("sessionId");
      const folder = field("path");
      if (!sessionId || !folder) {
        stream.resume();
        res.status(400).json({ error: "Missing sessionId or path field" });
        return;
      }
      const session = openSession(deps, sessionId, res);
      if (!session) return void stream.resume();

      const flow = speedLimits.flow(userId, transferIdOf(field("transfer")));
      res.once("close", () => flow.close());
      const body = flow.through(stream);
      // Whoever writes reports the error; a late one has no other listener.
      body.on("error", () => {});
      const path = joinPath(folder, name);
      const modified = Number(field("modified") || Number.NaN);
      const startedAt = Date.now();
      ctx.log.info(`Streaming file upload started: ${sessionId} (${path})`);
      uploadStream({
        session,
        body,
        path,
        // Legacy desktop transfers omit this field; browser batches always
        // send a decision.
        overwrite: field("overwrite") !== "false",
        uploadRoot: field("uploadRoot") || undefined,
        // Folder sync asks for this, and for the file's own time.
        atomic: field("atomic") === "true",
        modified: Number.isFinite(modified) ? modified : undefined,
        signal,
      }).then(
        () => {
          ctx.log.info(
            `Streaming file upload completed: ${sessionId} (${path}, duration=${Date.now() - startedAt}ms)`,
          );
          res.json({
            message: "File uploaded successfully",
            path,
            toast: { type: "success", message: `File uploaded: ${path}` },
          });
        },
        (error: Error) => {
          if (!(error instanceof UploadStoppedError))
            ctx.log.error(`Upload failed: ${sessionId} (${path})`, error);
          sendUploadFailure(res, error);
        },
      );
    };

    receiveUpload(req, res, onFile, (error) => {
      if (error)
        ctx.log.error("Stream upload body failed to parse:", error as Error);
      if ((!error && handled) || res.headersSent || signal.aborted) return;
      res.status(400).json({
        error: error ? "Upload body is not valid" : "No file was sent",
      });
    });
  });
}
