import type { Express } from "express";
import { registerFileChunkUploadRoutes } from "./chunk-upload-routes.js";
import { joinPath, openSession, type SessionDeps } from "./open-session.js";
import { saveFile, sendSaveFailure } from "./save-file.js";
import { speedLimits } from "./speed-limit.js";
import { registerFileStreamUploadRoutes } from "./stream-upload-routes.js";
import { decodeWriteContent } from "./write-content.js";

/** Uploads: one request, a stream, or chunks. */
export function registerFileUploadRoutes(
  app: Express,
  deps: SessionDeps,
): void {
  const { ctx } = deps;

  /**
   * @openapi
   * /plugin-api/file-manager/uploadFile:
   *   post:
   *     summary: Upload a file
   *     description: Uploads a file to the remote host.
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
   *               content:
   *                 type: string
   *                 format: byte
   *                 description: The file as base64.
   *               fileName:
   *                 type: string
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
  app.post("/uploadFile", async (req, res) => {
    const { sessionId, path: filePath, content, fileName } = req.body;
    const session = openSession(deps, sessionId, res);
    if (!session) return;
    if (!filePath || !fileName || content === undefined) {
      return res
        .status(400)
        .json({ error: "File path, name, and content are required" });
    }
    let bytes: Buffer;
    try {
      bytes = decodeWriteContent(content, "base64");
    } catch {
      return res.status(400).json({ error: "Invalid file content format" });
    }

    const fullPath = joinPath(filePath, fileName);
    const file = `${sessionId} (${fullPath}, bytes=${bytes.length})`;
    ctx.log.info(`File upload started: ${file}`);
    const flow = speedLimits.flow(ctx.currentActor()!);
    try {
      await flow.take(bytes.length);
      await saveFile(session, fullPath, bytes);
      ctx.log.info(`File upload completed: ${file}`);
      res.json({
        message: "File uploaded successfully",
        path: fullPath,
        toast: { type: "success", message: `File uploaded: ${fullPath}` },
      });
    } catch (error) {
      ctx.log.error(`Upload failed: ${file}`, error as Error);
      sendSaveFailure(res, "Upload failed", error);
    } finally {
      flow.close();
    }
  });

  registerFileStreamUploadRoutes(app, deps);
  registerFileChunkUploadRoutes(app, deps);
}
