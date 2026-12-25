import type { Express } from "express";
import { shellQuote } from "../../../types/shell-quote.js";
import { sendRemoteFailure } from "./error-message.js";
import { runCommand } from "./exec-collected.js";
import { openSession, type SessionDeps } from "./open-session.js";
import { getSessionSftp } from "./session.js";
import { promisifySftpStat } from "./sftp-promisify.js";
import {
  decodeWriteContent,
  restoreModeIfChanged,
  sudoWrite,
  writeOverSftp,
  writeOverShell,
} from "./write-content.js";

/** Saving a file from the editor. */
export function registerFileWriteRoutes(app: Express, deps: SessionDeps): void {
  const { ctx } = deps;

  /**
   * @openapi
   * /plugin-api/file-manager/writeFile:
   *   post:
   *     summary: Write to a file
   *     description: Writes content to a file on the remote host and preserves the existing permissions when the file already exists.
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
   *     responses:
   *       200:
   *         description: File written successfully.
   *       403:
   *         description: Permission denied; needsSudo is set when a sudo password would help.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       422:
   *         description: The host refused it, the answer says why.
   *       500:
   *         description: Failed to write file.
   */
  app.post("/writeFile", async (req, res) => {
    const { sessionId, path: filePath, content, encoding } = req.body;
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

    let mode: number | undefined;
    const written = () => {
      ctx.log.info(`File written successfully: ${file}`);
      res.json({
        message: "File written successfully",
        path: filePath,
        toast: { type: "success", message: `File written: ${filePath}` },
      });
    };
    const modeLost = (error: string) =>
      ctx.log.warn(
        `Failed to restore file permissions after save: ${file} ${error}`,
      );

    try {
      const sftp = await getSessionSftp(session);
      const stats = await promisifySftpStat(sftp, filePath).catch(() => null);
      if (stats?.isFile()) mode = stats.mode & 0o7777;
      await writeOverSftp(sftp, filePath, bytes);
      if (mode !== undefined) {
        await restoreModeIfChanged(sftp, filePath, mode).catch((error: Error) =>
          modeLost(error.message),
        );
      }
      return written();
    } catch (error) {
      ctx.log.warn(
        `SFTP write failed, trying the shell: ${(error as Error).message}`,
      );
    }

    if (!session.isConnected) {
      return res.status(500).json({ error: "SSH session disconnected" });
    }
    try {
      const result = await writeOverShell(session, filePath, bytes);
      if (!result.written) {
        const denied = /permission denied/i.test(result.stderr);
        if (!denied || !session.sudoPassword) {
          ctx.log.error(
            `Shell write failed with code ${result.code}: ${result.stderr}`,
          );
          const error = `Write failed: ${result.stderr}`;
          return res.status(denied ? 403 : 422).json({
            error,
            needsSudo: denied,
            toast: { type: "error", message: error },
          });
        }
        if (!(await sudoWrite(session, bytes, filePath, session.sudoPassword)))
          return res
            .status(403)
            .json({ error: "Permission denied", needsSudo: true });
        // Root wrote into the same file, so its mode is unchanged.
        mode = undefined;
      }
      if (mode !== undefined) {
        const chmod = `chmod -- ${mode.toString(8)} ${shellQuote(filePath)}`;
        const { code, stderr } = await runCommand(session, chmod).catch(
          (error: Error) => ({ code: 1, stderr: error.message }),
        );
        if (code !== 0) modeLost(stderr);
      }
      written();
    } catch (error) {
      ctx.log.error("Shell write failed:", error as Error);
      sendRemoteFailure(res, "Write failed", error);
    }
  });
}
