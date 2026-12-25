import type { Express } from "express";
import { sendRemoteFailure } from "./error-message.js";
import { joinPath, openSession, type SessionDeps } from "./open-session.js";
import { getSessionSftp } from "./session.js";
import { registerFileStreamUploadRoutes } from "./stream-upload-routes.js";
import {
  decodeWriteContent,
  sudoWrite,
  writeOverSftp,
  writeOverShell,
} from "./write-content.js";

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
    const uploaded = () => {
      ctx.log.info(`File upload completed: ${file}`);
      res.json({
        message: "File uploaded successfully",
        path: fullPath,
        toast: { type: "success", message: `File uploaded: ${fullPath}` },
      });
    };

    try {
      await writeOverSftp(await getSessionSftp(session), fullPath, bytes);
      return uploaded();
    } catch (error) {
      ctx.log.warn(
        `SFTP upload failed, trying the shell: ${(error as Error).message}`,
      );
    }
    if (!session.isConnected) {
      return res.status(500).json({ error: "SSH session disconnected" });
    }
    try {
      const result = await writeOverShell(session, fullPath, bytes);
      if (result.written) return uploaded();
      if (
        session.sudoPassword &&
        /permission denied/i.test(result.stderr) &&
        (await sudoWrite(session, bytes, fullPath, session.sudoPassword))
      )
        return uploaded();
      ctx.log.error(
        `Shell upload failed with code ${result.code}: ${result.stderr}`,
      );
      const error = `Upload failed: ${result.stderr}`;
      res.status(422).json({ error, toast: { type: "error", message: error } });
    } catch (error) {
      ctx.log.error("Shell upload failed:", error as Error);
      sendRemoteFailure(res, "Upload failed", error);
    }
  });

  registerFileStreamUploadRoutes(app, deps);
}
