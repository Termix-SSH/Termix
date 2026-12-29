import type { Express } from "express";
import { openSession, type SessionDeps } from "./open-session.js";
import { fileVersion, saveFile, sendSaveFailure } from "./save-file.js";
import { speedLimits } from "./speed-limit.js";
import { decodeWriteContent } from "./write-content.js";

/** Saving a file from the editor. */
export function registerFileWriteRoutes(app: Express, deps: SessionDeps): void {
  const { ctx } = deps;

  /**
   * @openapi
   * /plugin-api/file-manager/writeFile:
   *   post:
   *     summary: Write to a file
   *     description: Writes content to a file on the remote host. The old file stays until the new content is complete, and its owner and permissions are kept.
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
   *               encoding:
   *                 type: string
   *                 enum: [utf8, base64]
   *                 description: How content is encoded. Defaults to utf8.
   *               expected:
   *                 type: string
   *                 description: The version readFile gave. The save is refused with 409 when the file is another one by now.
   *     responses:
   *       200:
   *         description: File written successfully.
   *       403:
   *         description: Permission denied; needsSudo is set when a sudo password would help.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       409:
   *         description: The file changed since expected was read. Holds conflict and the version it has now.
   *       422:
   *         description: The host refused it, the answer says why.
   *       500:
   *         description: Failed to write file.
   */
  app.post("/writeFile", async (req, res) => {
    const { sessionId, path: filePath, content, encoding, expected } = req.body;
    const session = openSession(deps, sessionId, res);
    if (!session) return;
    if (!filePath) {
      return res.status(400).json({ error: "File path is required" });
    }
    if (content === undefined) {
      return res.status(400).json({ error: "File content is required" });
    }
    let bytes: Buffer;
    try {
      bytes = decodeWriteContent(content, encoding);
    } catch {
      return res.status(400).json({ error: "Invalid file content format" });
    }
    const file = `${sessionId} (${filePath}, bytes=${bytes.length})`;
    ctx.log.info(`Writing file: ${file}`);
    const flow = speedLimits.flow(ctx.currentActor()!);

    try {
      const found = await fileVersion(session, filePath);
      if (typeof expected === "string" && found && found !== expected) {
        return res.status(409).json({
          error: "The file was changed by someone else since it was opened",
          conflict: true,
          version: found,
        });
      }
      await flow.take(bytes.length);
      await saveFile(session, filePath, bytes);
      ctx.log.info(`File written successfully: ${file}`);
      res.json({
        message: "File written successfully",
        path: filePath,
        version: await fileVersion(session, filePath),
        toast: { type: "success", message: `File written: ${filePath}` },
      });
    } catch (error) {
      ctx.log.error(`Write failed: ${file}`, error as Error);
      sendSaveFailure(res, "Write failed", error);
    } finally {
      flow.close();
    }
  });
}
