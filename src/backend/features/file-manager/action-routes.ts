import type { Express } from "express";
import { promisifySftpChmod, promisifySftpStat } from "./sftp-promisify.js";
import { getSessionSftp, isSftpUnavailable } from "./session.js";
import { answerWithCommand, runCommand } from "./exec-collected.js";
import { isEntryName, openSession, type SessionDeps } from "./open-session.js";
import { buildTransferCommand } from "./operation-commands.js";
import { canRetryWithSudo } from "./sudo-write-stream.js";
import { trimEnd } from "./trim.js";
import { sendRemoteFailure } from "./error-message.js";
import { shellQuote } from "../../../types/shell-quote.js";

/** Like the SFTP way: three digits leave setuid, setgid and sticky alone. */
function chmodCommand(path: string, permissions: string): string {
  const file = shellQuote(path);
  if (permissions.length === 4)
    return `chmod -- ${permissions} ${file} && echo "SUCCESS"`;
  return `f=${file}; k=; [ -u "$f" ] && k=u+s; [ -g "$f" ] && k="$k\${k:+,}g+s"; [ -k "$f" ] && k="$k\${k:+,}+t"; chmod -- ${permissions} "$f" && { [ -z "$k" ] || chmod -- "$k" "$f"; } && echo "SUCCESS"`;
}

export function registerFileActionRoutes(
  app: Express,
  deps: SessionDeps & { scheduleSessionCleanup: (sessionId: string) => void },
): void {
  const { ctx, scheduleSessionCleanup } = deps;

  /**
   * @openapi
   * /plugin-api/file-manager/copyItem:
   *   post:
   *     summary: Copy a file or directory
   *     description: Copies a file or directory on the remote host.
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
   *               sourcePath:
   *                 type: string
   *               targetDir:
   *                 type: string
   *               hostId:
   *                 type: integer
   *               userId:
   *                 type: string
   *     responses:
   *       200:
   *         description: Item copied successfully.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       422:
   *         description: The host refused it, the answer says why.
   *       500:
   *         description: Failed to copy item.
   */
  app.post("/copyItem", async (req, res) => {
    const { sessionId, sourcePath, targetDir, hostId, targetName, overwrite } =
      req.body;
    if (
      !sessionId ||
      typeof sourcePath !== "string" ||
      !sourcePath ||
      typeof targetDir !== "string" ||
      !targetDir
    ) {
      return res.status(400).json({ error: "Missing required parameters" });
    }
    if (targetName !== undefined && !isEntryName(targetName)) {
      return res.status(400).json({ error: "Invalid target name" });
    }
    const session = openSession(
      deps,
      sessionId,
      res,
      "SSH session not found or not connected",
    );
    if (!session) return;
    scheduleSessionCleanup(sessionId);

    const sourceName = sourcePath.split("/").pop() || "copied_item";
    const timestamp = Date.now().toString().slice(-8);
    const uniqueName = targetName ?? `${sourceName}_copy_${timestamp}`;
    const targetPath = `${trimEnd(targetDir)}/${uniqueName}`;

    // No hard timeout: a big copy can take a long time. The session stays
    // open while it runs, and a client that goes away stops it.
    const gone = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) gone.abort();
    });
    session.activeOperations++;
    try {
      const { code, stdout, stderr } = await runCommand(
        session,
        buildTransferCommand(
          "copy",
          sourcePath,
          targetPath,
          overwrite === true,
        ),
        { signal: gone.signal },
      );
      if (res.headersSent) return;
      if (code !== 0 || !stdout.includes("COPY_SUCCESS")) {
        const reason = stderr || stdout || "No error message available";
        ctx.log.error(
          `Copy failed with code ${code}: ${sourcePath} -> ${targetPath} ${reason}`,
        );
        return res.status(422).json({
          error: `Copy failed: ${reason}`,
          toast: { type: "error", message: `Copy failed: ${reason}` },
        });
      }
      ctx.log.info(
        `Item copied successfully: ${sourcePath} -> ${targetPath} (sessionId=${sessionId}, hostId=${hostId})`,
      );
      res.json({
        message: "Item copied successfully",
        sourcePath,
        targetPath,
        uniqueName,
        toast: {
          type: "success",
          message: `Successfully copied to: ${uniqueName}`,
        },
      });
    } catch (error) {
      if (gone.signal.aborted) return;
      ctx.log.error("SSH copyItem error:", error as Error);
      sendRemoteFailure(res, "Failed to copy", error);
    } finally {
      session.activeOperations--;
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/executeFile:
   *   post:
   *     summary: Execute a file
   *     description: Executes a file on the remote host.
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
   *               filePath:
   *                 type: string
   *     responses:
   *       200:
   *         description: File execution result.
   *       400:
   *         description: Missing required parameters or SSH connection not available.
   *       500:
   *         description: Failed to execute file.
   */
  app.post("/executeFile", async (req, res) => {
    const { sessionId, filePath } = req.body;
    const session = openSession(
      deps,
      sessionId,
      res,
      "SSH connection not available",
    );
    if (!session) return;
    if (!filePath) {
      return res.status(400).json({ error: "File path is required" });
    }

    const file = shellQuote(filePath);
    try {
      const check = await runCommand(session, `test -x ${file}`);
      if (check.code !== 0) {
        return res.status(400).json({ error: "File is not executable" });
      }
      const { code, stdout, stderr } = await runCommand(
        session,
        `cd "$(dirname ${file})" && ${file} 2>&1; echo "EXIT_CODE:$?"`,
      );
      const reported = /EXIT_CODE:(\d+)\s*$/.exec(stdout);
      const exitCode = reported ? Number(reported[1]) : code;
      const output = stdout.slice(0, reported?.index).trim();
      ctx.log.info(
        `File execution completed: ${sessionId} (${filePath}, exitCode=${exitCode}, outputLength=${output.length}, errorLength=${stderr.length})`,
      );
      res.json({
        success: true,
        exitCode,
        output,
        error: stderr,
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      ctx.log.error("SSH executeFile error:", error as Error);
      res.status(500).json({ error: "Failed to execute file" });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/changePermissions:
   *   post:
   *     summary: Change file permissions
   *     description: Changes the permissions of a file on the remote host.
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
   *               permissions:
   *                 type: string
   *                 description: Octal digits. Three keep setuid, setgid and sticky as they are, four set them.
   *     responses:
   *       200:
   *         description: Permissions changed successfully.
   *       400:
   *         description: Missing required parameters or SSH connection not available.
   *       408:
   *         description: Permission change timed out.
   *       422:
   *         description: The host refused it, the answer says why.
   *       500:
   *         description: Failed to change permissions.
   */
  app.post("/changePermissions", async (req, res) => {
    const { sessionId, path } = req.body;
    const permissions = String(req.body.permissions ?? "");
    const session = openSession(
      deps,
      sessionId,
      res,
      "SSH connection not available",
    );
    if (!session) return;
    if (!path) {
      return res.status(400).json({ error: "File path is required" });
    }
    if (!/^[0-7]{3,4}$/.test(permissions)) {
      return res.status(400).json({
        error: "Valid permissions required (e.g., 755, 644)",
      });
    }
    scheduleSessionCleanup(sessionId);

    const success = {
      success: true,
      message: "Permissions changed successfully",
    };
    const label = "Failed to change permissions";
    let sftpOpened = false;
    try {
      const sftp = await getSessionSftp(session);
      sftpOpened = true;
      let mode = Number.parseInt(permissions, 8);
      // Three digits say nothing about setuid, setgid and sticky.
      if (permissions.length === 3)
        mode |= (await promisifySftpStat(sftp, path)).mode & 0o7000;
      await promisifySftpChmod(sftp, path, mode);
      return res.json(success);
    } catch (error) {
      if (
        !canRetryWithSudo(session, error) &&
        (sftpOpened || session.usedSftp || !isSftpUnavailable(error))
      ) {
        const denied = (error as { code?: number })?.code === 3;
        return res
          .status(denied ? 403 : 409)
          .json({ error: denied ? "Permission denied" : label });
      }
    }
    await answerWithCommand(
      ctx,
      res,
      session,
      chmodCommand(path, permissions),
      {
        label,
        failed: label,
        denied: `Cannot change ${path}.`,
        success,
        timeout: {
          ms: 10_000,
          error: "Permission change timed out. SSH connection may be unstable.",
        },
      },
    );
  });
}
