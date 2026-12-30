import type { Request, Response } from "express";
import {
  receiveUpload,
  type StreamedFile,
} from "../../../http/streamed-upload.js";
import { isEntryName, isFullPath } from "../open-session.js";
import { speedLimits, transferIdOf } from "../speed-limit.js";
import { goneSignal } from "../stream-upload-routes.js";
import { refuse, type RemoteRoutes } from "./sessions.js";
import { joinPath } from "./types.js";

export function registerUploadRoute({
  app,
  ctx,
  at,
  sessions,
}: RemoteRoutes): void {
  /**
   * @openapi
   * /plugin-api/file-manager/{protocol}/uploadFileStream:
   *   post:
   *     summary: Upload a file over FTP, WebDAV, SMB or into a container
   *     description: A file with the same name stays as it was until the new one is complete.
   *     tags: [File Manager]
   *     parameters:
   *       - { in: path, name: protocol, required: true, schema: { type: string } }
   *     requestBody:
   *       required: true
   *       content:
   *         multipart/form-data:
   *           schema:
   *             type: object
   *             required: [sessionId, path, file]
   *             properties:
   *               sessionId: { type: string }
   *               path: { type: string }
   *               fileName: { type: string }
   *               overwrite: { type: string, enum: ["true", "false"] }
   *               transfer: { type: string, description: Groups requests for the speed limit. }
   *               file: { type: string, format: binary }
   *     responses:
   *       200: { description: Uploaded. }
   *       400: { description: Bad session, folder or form. }
   *       401: { description: Authentication required. }
   *       409: { description: Something with this name exists and overwrite is false. }
   *       422: { description: "The server refused it, the answer says why." }
   */
  app.post(at("/uploadFileStream"), (req: Request, res: Response) => {
    if (!ctx.currentActor())
      return res.status(401).json({ error: "Authentication required" });
    if (!req.headers["content-type"]?.includes("multipart/form-data")) {
      return res
        .status(400)
        .json({ error: "Expected multipart/form-data request" });
    }
    const signal = goneSignal(req, res);
    let handled = false;

    const onFile = (
      { name: sentName, stream }: StreamedFile,
      field: (name: string) => string,
    ) => {
      // One file per request.
      if (handled) return void stream.resume();
      handled = true;
      const session = sessions.require(field("sessionId"), res);
      if (!session) return void stream.resume();
      const folder = field("path") || "/";
      const name = (field("fileName") || sentName).replace(/[\\/]/g, "");
      if (!isEntryName(name) || !isFullPath(folder)) {
        stream.resume();
        res.status(400).json({ error: "File name is required" });
        return;
      }
      const path = joinPath(folder, name);
      const flow = speedLimits.flow(
        session.userId,
        transferIdOf(field("transfer")),
      );
      res.once("close", () => flow.close());
      const body = flow.through(stream);
      // The upload reports the error; a late one here has no other listener.
      body.on("error", () => {});
      const stop = () => body.destroy(new Error("The upload was stopped"));
      signal.addEventListener("abort", stop, { once: true });
      if (signal.aborted) stop();
      sessions
        .use(session, (fs) =>
          fs.uploadFrom(body, path, field("overwrite") !== "false"),
        )
        .then(
          () => res.json({ message: "File uploaded successfully", path }),
          (error) => {
            body.destroy();
            if (!signal.aborted && !res.headersSent) refuse(res, error);
          },
        );
    };

    receiveUpload(req, res, onFile, (error) => {
      if ((!error && handled) || res.headersSent || signal.aborted) return;
      res.status(400).json({
        error: error ? "Upload body is not valid" : "No file was sent",
      });
    });
  });
}
