import type { Express } from "express";
import { promisifySftpChmod } from "./sftp-promisify.js";
import {
  getSessionSftp,
  isSftpUnavailable,
  type SSHSession,
} from "./session.js";
import { execCollected } from "./exec-collected.js";
import { buildTransferCommand } from "./operation-commands.js";
import { trimEnd } from "./trim.js";
import { sendRemoteFailure } from "./error-message.js";
import { escapeSingleQuoted } from "../../../types/shell-quote.js";
import type { FeatureContext } from "../types.js";

type FileActionRoutesDeps = {
  ctx: FeatureContext;
  sshSessions: Record<string, SSHSession>;
  scheduleSessionCleanup: (sessionId: string) => void;
  verifySessionOwnership: (session: SSHSession, userId: string) => boolean;
};

export function registerFileActionRoutes(
  app: Express,
  {
    ctx,
    sshSessions,
    scheduleSessionCleanup,
    verifySessionOwnership,
  }: FileActionRoutesDeps,
): void {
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
    const userId = ctx.currentActor()!;

    if (
      !sessionId ||
      typeof sourcePath !== "string" ||
      !sourcePath ||
      typeof targetDir !== "string" ||
      !targetDir
    ) {
      return res.status(400).json({ error: "Missing required parameters" });
    }

    if (
      targetName !== undefined &&
      (typeof targetName !== "string" ||
        !targetName ||
        targetName === "." ||
        targetName === ".." ||
        /[/\0]/.test(targetName))
    ) {
      return res.status(400).json({ error: "Invalid target name" });
    }

    const sshConn = sshSessions[sessionId];
    if (!sshConn || !sshConn.isConnected) {
      return res
        .status(400)
        .json({ error: "SSH session not found or not connected" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    sshConn.lastActive = Date.now();
    scheduleSessionCleanup(sessionId);

    const sourceName = sourcePath.split("/").pop() || "copied_item";

    const timestamp = Date.now().toString().slice(-8);
    const uniqueName = targetName ?? `${sourceName}_copy_${timestamp}`;
    const targetPath = `${trimEnd(targetDir)}/${uniqueName}`;
    const copyCommand = buildTransferCommand(
      "copy",
      sourcePath,
      targetPath,
      overwrite === true,
    );

    // No hard timeout: a big copy can take a long time. The session stays
    // open while it runs, and a client that goes away stops the wait.
    let finished = false;
    sshConn.activeOperations++;
    const finish = () => {
      if (finished) return;
      finished = true;
      sshConn.activeOperations--;
    };

    execCollected(sshConn, copyCommand, (err, stream) => {
      if (err) {
        finish();
        ctx.log.error("SSH copyItem error:", err);
        if (!res.headersSent) {
          return sendRemoteFailure(res, "Failed to copy", err);
        }
        return;
      }

      res.on("close", () => {
        if (!res.writableFinished) {
          finish();
          stream.close();
        }
      });

      let errorData = "";
      let stdoutData = "";

      stream.on("data", (data: Buffer) => {
        stdoutData += data.toString();
      });

      stream.stderr.on("data", (data: Buffer) => {
        errorData += data.toString();
      });

      stream.on("close", (code) => {
        finish();

        if (code !== 0 || !stdoutData.includes("COPY_SUCCESS")) {
          const fullErrorInfo =
            errorData || stdoutData || "No error message available";
          ctx.log.error(
            `SSH copyItem command failed with code ${code}: ${sourcePath} -> ${targetPath} ${fullErrorInfo}`,
          );
          if (!res.headersSent) {
            res.status(422).json({
              error: `Copy failed: ${fullErrorInfo}`,
              toast: {
                type: "error",
                message: `Copy failed: ${fullErrorInfo}`,
              },
            });
          }
          return;
        }

        ctx.log.info(
          `Item copied successfully: ${sourcePath} -> ${targetPath} (sessionId=${sessionId}, hostId=${hostId})`,
        );
        if (!res.headersSent) {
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
        }
      });

      stream.on("error", (streamErr) => {
        finish();
        ctx.log.error("SSH copyItem stream error:", streamErr);
        if (!res.headersSent) {
          sendRemoteFailure(res, "Stream error", streamErr);
        }
      });
    });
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
    const sshConn = sshSessions[sessionId];
    const userId = ctx.currentActor()!;

    if (!sshConn || !sshConn.isConnected) {
      ctx.log.error(
        `SSH connection not found or not connected for executeFile: ${sessionId} (hasConnection=${!!sshConn}, isConnected=${sshConn?.isConnected})`,
      );
      return res.status(400).json({ error: "SSH connection not available" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    if (!filePath) {
      return res.status(400).json({ error: "File path is required" });
    }

    const escapedPath = escapeSingleQuoted(filePath);

    const checkCommand = `test -x '${escapedPath}' && echo "EXECUTABLE" || echo "NOT_EXECUTABLE"`;

    execCollected(sshConn, checkCommand, (checkErr, checkStream) => {
      if (checkErr) {
        ctx.log.error("SSH executeFile check error:", checkErr);
        return res
          .status(500)
          .json({ error: "Failed to check file executability" });
      }

      let checkResult = "";
      checkStream.on("data", (data) => {
        checkResult += data.toString();
      });

      checkStream.on("close", () => {
        if (checkResult.trim() !== "EXECUTABLE") {
          return res.status(400).json({ error: "File is not executable" });
        }

        const executeCommand = `cd "$(dirname '${escapedPath}')" && '${escapedPath}' 2>&1; echo "EXIT_CODE:$?"`;

        execCollected(sshConn, executeCommand, (err, stream) => {
          if (err) {
            ctx.log.error("SSH executeFile error:", err);
            return res.status(500).json({ error: "Failed to execute file" });
          }

          let output = "";
          let errorOutput = "";

          stream.on("data", (data) => {
            output += data.toString();
          });

          stream.stderr.on("data", (data) => {
            errorOutput += data.toString();
          });

          stream.on("close", (code) => {
            const exitCodeMatch = output.match(/EXIT_CODE:(\d+)$/);
            const actualExitCode = exitCodeMatch
              ? parseInt(exitCodeMatch[1])
              : code;
            const cleanOutput = output.replace(/EXIT_CODE:\d+$/, "").trim();

            ctx.log.info(
              `File execution completed: ${sessionId} (${filePath}, exitCode=${actualExitCode}, outputLength=${cleanOutput.length}, errorLength=${errorOutput.length})`,
            );

            res.json({
              success: true,
              exitCode: actualExitCode,
              output: cleanOutput,
              error: errorOutput,
              timestamp: new Date().toISOString(),
            });
          });

          stream.on("error", (streamErr) => {
            ctx.log.error("SSH executeFile stream error:", streamErr);
            if (!res.headersSent) {
              res.status(500).json({ error: "Execution stream error" });
            }
          });
        });
      });
    });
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
    const { sessionId, path, permissions } = req.body;
    const sshConn = sshSessions[sessionId];
    const userId = ctx.currentActor()!;

    if (!sshConn || !sshConn.isConnected) {
      ctx.log.error(
        `SSH connection not found or not connected for changePermissions: ${sessionId} (hasConnection=${!!sshConn}, isConnected=${sshConn?.isConnected})`,
      );
      return res.status(400).json({ error: "SSH connection not available" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    if (!path) {
      return res.status(400).json({ error: "File path is required" });
    }

    if (!permissions || !/^\d{3,4}$/.test(permissions)) {
      return res.status(400).json({
        error: "Valid permissions required (e.g., 755, 644)",
      });
    }

    sshConn.lastActive = Date.now();
    scheduleSessionCleanup(sessionId);

    const octalPerms = permissions.slice(-3);
    let sftpOpened = false;
    try {
      const sftp = await getSessionSftp(sshConn);
      sftpOpened = true;
      await promisifySftpChmod(sftp, path, Number.parseInt(octalPerms, 8));
      return res.json({
        success: true,
        message: "Permissions changed successfully",
      });
    } catch (error) {
      if (sftpOpened || sshConn.usedSftp || !isSftpUnavailable(error)) {
        const denied = (error as { code?: number })?.code === 3;
        return res.status(denied ? 403 : 409).json({
          error: denied ? "Permission denied" : "Failed to change permissions",
        });
      }
    }
    const escapedPath = escapeSingleQuoted(path);
    const command = `chmod -- ${octalPerms} '${escapedPath}' && echo "SUCCESS"`;

    ctx.log.info(
      `Changing file permissions: ${sessionId} (${path}, permissions=${octalPerms})`,
    );

    const commandTimeout = setTimeout(() => {
      if (!res.headersSent) {
        ctx.log.error(
          `changePermissions command timeout: ${sessionId} (${path}, permissions=${octalPerms})`,
        );
        res.status(408).json({
          error: "Permission change timed out. SSH connection may be unstable.",
        });
      }
    }, 10000);

    execCollected(sshConn, command, (err, stream) => {
      if (err) {
        clearTimeout(commandTimeout);
        ctx.log.error(
          `SSH changePermissions exec error: ${sessionId} (${path}, permissions=${octalPerms})`,
          err,
        );
        if (!res.headersSent) {
          return res
            .status(500)
            .json({ error: "Failed to change permissions" });
        }
        return;
      }

      let outputData = "";
      let errorOutput = "";

      stream.on("data", (chunk: Buffer) => {
        outputData += chunk.toString();
      });

      stream.stderr.on("data", (data: Buffer) => {
        errorOutput += data.toString();
      });

      stream.on("close", (code) => {
        clearTimeout(commandTimeout);

        if (outputData.includes("SUCCESS")) {
          ctx.log.info(
            `File permissions changed successfully: ${sessionId} (${path}, permissions=${octalPerms})`,
          );

          if (!res.headersSent) {
            res.json({
              success: true,
              message: "Permissions changed successfully",
            });
          }
          return;
        }

        if (code !== 0) {
          ctx.log.error(
            `chmod command failed: ${sessionId} (${path}, permissions=${octalPerms}, exitCode=${code}, error=${errorOutput})`,
          );
          if (!res.headersSent) {
            return res.status(422).json({
              error: errorOutput || "Failed to change permissions",
            });
          }
          return;
        }

        ctx.log.info(
          `File permissions changed successfully: ${sessionId} (${path}, permissions=${octalPerms})`,
        );

        if (!res.headersSent) {
          res.json({
            success: true,
            message: "Permissions changed successfully",
          });
        }
      });

      stream.on("error", (streamErr) => {
        clearTimeout(commandTimeout);
        ctx.log.error(
          `SSH changePermissions stream error: ${sessionId} (${path}, permissions=${octalPerms})`,
          streamErr,
        );
        if (!res.headersSent) {
          res
            .status(500)
            .json({ error: "Stream error while changing permissions" });
        }
      });
    });
  });
}
