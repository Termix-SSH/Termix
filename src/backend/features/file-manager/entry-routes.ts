import type { Express, Response } from "express";
import {
  getSessionSftp,
  isSftpUnavailable,
  type SSHSession,
} from "./session.js";
import { execCollected } from "./exec-collected.js";
import {
  promisifySftpClose,
  promisifySftpOpen,
  promisifySftpRename,
  SFTP_OPEN_CREATE,
} from "./sftp-promisify.js";
import { ensureDirectoryTreeSftp } from "./transfer-sftp-dir.js";
import { assertNoLinksBelow, UploadGuardError } from "./upload-guard.js";
import { buildTransferCommand } from "./operation-commands.js";

import { sendRemoteFailure } from "./error-message.js";
import { escapeSingleQuoted } from "../../../types/shell-quote.js";
import type { FeatureContext } from "../types.js";

type AnswerIfSessionLost = (
  session: SSHSession,
  error: unknown,
  res: Response,
) => boolean;

/** Making, renaming and moving files and folders. */
export function registerFileEntryRoutes(
  app: Express,
  {
    ctx,
    sshSessions,
    verifySessionOwnership,
    answerIfSessionLost,
  }: {
    ctx: FeatureContext;
    sshSessions: Record<string, SSHSession>;
    verifySessionOwnership: (session: SSHSession, userId: string) => boolean;
    answerIfSessionLost: AnswerIfSessionLost;
  },
): void {
  /**
   * @openapi
   * /plugin-api/file-manager/createFile:
   *   post:
   *     summary: Create a file
   *     description: Creates an empty file on the remote host.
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
   *               fileName:
   *                 type: string
   *     responses:
   *       200:
   *         description: File created successfully.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       403:
   *         description: Permission denied.
   *       422:
   *         description: The host refused it, the answer says why.
   *       500:
   *         description: Failed to create file.
   */
  app.post("/createFile", async (req, res) => {
    const { sessionId, path: filePath, fileName } = req.body;
    const sshConn = sshSessions[sessionId];
    const userId = ctx.currentActor()!;

    if (!sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }

    if (!sshConn?.isConnected) {
      return res.status(400).json({ error: "SSH connection not established" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    if (
      typeof filePath !== "string" ||
      !filePath ||
      typeof fileName !== "string" ||
      !fileName ||
      fileName === "." ||
      fileName === ".." ||
      /[/\0]/.test(fileName)
    ) {
      return res.status(400).json({ error: "File path and name are required" });
    }

    sshConn.lastActive = Date.now();

    const fullPath = filePath.endsWith("/")
      ? filePath + fileName
      : filePath + "/" + fileName;
    let sftpOpened = false;
    try {
      const sftp = await getSessionSftp(sshConn);
      sftpOpened = true;
      const handle = await promisifySftpOpen(
        sftp,
        fullPath,
        SFTP_OPEN_CREATE,
        0o666,
      );
      await promisifySftpClose(sftp, handle);
      return res.json({
        message: "File created successfully",
        path: fullPath,
        toast: { type: "success", message: `File created: ${fullPath}` },
      });
    } catch (error) {
      if (answerIfSessionLost(sshConn, error, res)) return;
      if (sftpOpened || sshConn.usedSftp || !isSftpUnavailable(error)) {
        const denied = (error as { code?: number })?.code === 3;
        return res.status(denied ? 403 : 409).json({
          error: denied ? "Permission denied" : "Failed to create file",
        });
      }
    }
    const escapedPath = escapeSingleQuoted(fullPath);

    const createCommand = `touch -- '${escapedPath}' && echo "SUCCESS" && exit 0`;

    execCollected(sshConn, createCommand, (err, stream) => {
      if (err) {
        ctx.log.error("SSH createFile error:", err);
        if (!res.headersSent) {
          return sendRemoteFailure(res, "Failed to create file", err);
        }
        return;
      }

      let outputData = "";
      let errorData = "";

      stream.on("data", (chunk: Buffer) => {
        outputData += chunk.toString();
      });

      stream.stderr.on("data", (chunk: Buffer) => {
        errorData += chunk.toString();

        if (chunk.toString().includes("Permission denied")) {
          ctx.log.error(`Permission denied creating file: ${fullPath}`);
          if (!res.headersSent) {
            return res.status(403).json({
              error: `Permission denied: Cannot create file ${fullPath}. Check directory permissions.`,
            });
          }
          return;
        }
      });

      stream.on("close", (code) => {
        if (outputData.includes("SUCCESS")) {
          if (!res.headersSent) {
            res.json({
              message: "File created successfully",
              path: fullPath,
              toast: { type: "success", message: `File created: ${fullPath}` },
            });
          }
          return;
        }

        if (code !== 0) {
          ctx.log.error(
            `SSH createFile command failed with code ${code}: ${errorData.replace(/\n/g, " ").trim()}`,
          );
          if (!res.headersSent) {
            return res.status(422).json({
              error: `Command failed: ${errorData}`,
              toast: {
                type: "error",
                message: `File creation failed: ${errorData}`,
              },
            });
          }
          return;
        }

        if (!res.headersSent) {
          res.json({
            message: "File created successfully",
            path: fullPath,
            toast: { type: "success", message: `File created: ${fullPath}` },
          });
        }
      });

      stream.on("error", (streamErr) => {
        ctx.log.error("SSH createFile stream error:", streamErr);
        if (!res.headersSent) {
          sendRemoteFailure(res, "Stream error", streamErr);
        }
      });
    });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/createFolder:
   *   post:
   *     summary: Create a folder
   *     description: Creates a new folder on the remote host.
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
   *               folderName:
   *                 type: string
   *     responses:
   *       200:
   *         description: Folder created successfully.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       403:
   *         description: Permission denied.
   *       500:
   *         description: Failed to create folder.
   */
  app.post("/createFolder", async (req, res) => {
    const { sessionId, path: folderPath, folderName, uploadRoot } = req.body;
    const sshConn = sshSessions[sessionId];
    const userId = ctx.currentActor()!;

    if (!sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }

    if (!sshConn?.isConnected) {
      return res.status(400).json({ error: "SSH connection not established" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    if (!folderPath || !folderName) {
      return res
        .status(400)
        .json({ error: "Folder path and name are required" });
    }

    sshConn.lastActive = Date.now();

    const fullPath = folderPath.endsWith("/")
      ? folderPath + folderName
      : folderPath + "/" + folderName;
    ctx.log.info(`Creating directory: ${sessionId} (${fullPath})`);
    try {
      const sftp = await getSessionSftp(sshConn);
      if (typeof uploadRoot === "string" && uploadRoot) {
        await assertNoLinksBelow(sftp, uploadRoot, fullPath, "directory");
      }
      await ensureDirectoryTreeSftp(sftp, fullPath);
      res.json({
        message: "Folder created successfully",
        path: fullPath,
        toast: { type: "success", message: `Folder created: ${fullPath}` },
      });
    } catch (error) {
      if (error instanceof UploadGuardError) {
        return res.status(400).json({ error: error.message });
      }
      ctx.log.error("SFTP createFolder failed", error as Error);
      sendRemoteFailure(res, "Failed to create folder", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/renameItem:
   *   put:
   *     summary: Rename a file or directory
   *     description: Renames a file or directory on the remote host.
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
   *               oldPath:
   *                 type: string
   *               newName:
   *                 type: string
   *     responses:
   *       200:
   *         description: Item renamed successfully.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       403:
   *         description: Permission denied.
   *       422:
   *         description: The host refused it, the answer says why.
   *       500:
   *         description: Failed to rename item.
   */
  app.put("/renameItem", async (req, res) => {
    const { sessionId, oldPath, newName } = req.body;
    const sshConn = sshSessions[sessionId];
    const userId = ctx.currentActor()!;

    if (!sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }

    if (!sshConn?.isConnected) {
      return res.status(400).json({ error: "SSH connection not established" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    if (
      typeof oldPath !== "string" ||
      !oldPath ||
      typeof newName !== "string" ||
      !newName ||
      newName === "." ||
      newName === ".." ||
      /[/\0]/.test(newName)
    ) {
      return res
        .status(400)
        .json({ error: "Old path and new name are required" });
    }

    sshConn.lastActive = Date.now();

    const oldDir = oldPath.substring(0, oldPath.lastIndexOf("/") + 1);
    const newPath = oldDir + newName;
    ctx.log.info(`Renaming item: ${sessionId} (${oldPath} -> ${newPath})`);
    let sftpOpened = false;
    try {
      const sftp = await getSessionSftp(sshConn);
      sftpOpened = true;
      await promisifySftpRename(sftp, oldPath, newPath);
      return res.json({
        message: "Item renamed successfully",
        oldPath,
        newPath,
        toast: {
          type: "success",
          message: `Item renamed: ${oldPath} -> ${newPath}`,
        },
      });
    } catch (error) {
      if (answerIfSessionLost(sshConn, error, res)) return;
      if (sftpOpened || sshConn.usedSftp || !isSftpUnavailable(error)) {
        const denied = (error as { code?: number })?.code === 3;
        return res.status(denied ? 403 : 409).json({
          error: denied ? "Permission denied" : "Failed to rename item",
        });
      }
    }
    const escapedOldPath = escapeSingleQuoted(oldPath);
    const escapedNewPath = escapeSingleQuoted(newPath);

    const renameCommand = `mv '${escapedOldPath}' '${escapedNewPath}' && echo "SUCCESS" && exit 0`;

    execCollected(sshConn, renameCommand, (err, stream) => {
      if (err) {
        ctx.log.error("SSH renameItem error:", err);
        if (!res.headersSent) {
          return sendRemoteFailure(res, "Failed to rename", err);
        }
        return;
      }

      let outputData = "";
      let errorData = "";

      stream.on("data", (chunk: Buffer) => {
        outputData += chunk.toString();
      });

      stream.stderr.on("data", (chunk: Buffer) => {
        errorData += chunk.toString();

        if (chunk.toString().includes("Permission denied")) {
          ctx.log.error(`Permission denied renaming: ${oldPath}`);
          if (!res.headersSent) {
            return res.status(403).json({
              error: `Permission denied: Cannot rename ${oldPath}. Check file permissions.`,
            });
          }
          return;
        }
      });

      stream.on("close", (code) => {
        if (outputData.includes("SUCCESS")) {
          ctx.log.info(
            `Item renamed successfully: ${sessionId} (${oldPath} -> ${newPath})`,
          );
          if (!res.headersSent) {
            res.json({
              message: "Item renamed successfully",
              oldPath,
              newPath,
              toast: {
                type: "success",
                message: `Item renamed: ${oldPath} -> ${newPath}`,
              },
            });
          }
          return;
        }

        if (code !== 0) {
          ctx.log.error(
            `SSH renameItem command failed with code ${code}: ${errorData.replace(/\n/g, " ").trim()}`,
          );
          if (!res.headersSent) {
            return res.status(422).json({
              error: `Command failed: ${errorData}`,
              toast: { type: "error", message: `Rename failed: ${errorData}` },
            });
          }
          return;
        }

        ctx.log.info(
          `Item renamed successfully: ${sessionId} (${oldPath} -> ${newPath})`,
        );
        if (!res.headersSent) {
          res.json({
            message: "Item renamed successfully",
            oldPath,
            newPath,
            toast: {
              type: "success",
              message: `Item renamed: ${oldPath} -> ${newPath}`,
            },
          });
        }
      });

      stream.on("error", (streamErr) => {
        ctx.log.error("SSH renameItem stream error:", streamErr);
        if (!res.headersSent) {
          sendRemoteFailure(res, "Stream error", streamErr);
        }
      });
    });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/moveItem:
   *   put:
   *     summary: Move a file or directory
   *     description: Moves a file or directory on the remote host.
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
   *               oldPath:
   *                 type: string
   *               newPath:
   *                 type: string
   *     responses:
   *       200:
   *         description: Item moved successfully.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       403:
   *         description: Permission denied.
   *       408:
   *         description: Move operation timed out.
   *       422:
   *         description: The host refused it, the answer says why.
   *       500:
   *         description: Failed to move item.
   */
  app.put("/moveItem", async (req, res) => {
    const { sessionId, oldPath, newPath, overwrite } = req.body;
    const sshConn = sshSessions[sessionId];
    const userId = ctx.currentActor()!;

    if (!sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }

    if (!sshConn?.isConnected) {
      return res.status(400).json({ error: "SSH connection not established" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    if (
      typeof oldPath !== "string" ||
      !oldPath ||
      typeof newPath !== "string" ||
      !newPath
    ) {
      return res
        .status(400)
        .json({ error: "Old path and new path are required" });
    }

    sshConn.lastActive = Date.now();

    if (overwrite !== true) {
      try {
        const sftp = await getSessionSftp(sshConn);
        await promisifySftpRename(sftp, oldPath, newPath);
        return res.json({
          message: "Item moved successfully",
          oldPath,
          newPath,
          toast: {
            type: "success",
            message: `Item moved: ${oldPath} -> ${newPath}`,
          },
        });
      } catch (error) {
        if (answerIfSessionLost(sshConn, error, res)) return;
        // Cross-filesystem moves may need the guarded shell implementation.
      }
    }

    const moveCommand = buildTransferCommand(
      "move",
      oldPath,
      newPath,
      overwrite === true,
    );

    const commandTimeout = setTimeout(() => {
      if (!res.headersSent) {
        res.status(408).json({
          error: "Move operation timed out. SSH connection may be unstable.",
          toast: {
            type: "error",
            message:
              "Move operation timed out. SSH connection may be unstable.",
          },
        });
      }
    }, 60000);

    execCollected(sshConn, moveCommand, (err, stream) => {
      if (err) {
        clearTimeout(commandTimeout);
        ctx.log.error("SSH moveItem error:", err);
        if (!res.headersSent) {
          return sendRemoteFailure(res, "Failed to move", err);
        }
        return;
      }

      let outputData = "";
      let errorData = "";

      stream.on("data", (chunk: Buffer) => {
        outputData += chunk.toString();
      });

      stream.stderr.on("data", (chunk: Buffer) => {
        errorData += chunk.toString();

        if (chunk.toString().includes("Permission denied")) {
          ctx.log.error(`Permission denied moving: ${oldPath}`);
          if (!res.headersSent) {
            return res.status(403).json({
              error: `Permission denied: Cannot move ${oldPath}. Check file permissions.`,
              toast: {
                type: "error",
                message: `Permission denied: Cannot move ${oldPath}. Check file permissions.`,
              },
            });
          }
          return;
        }
      });

      stream.on("close", (code) => {
        clearTimeout(commandTimeout);
        if (outputData.includes("SUCCESS")) {
          if (!res.headersSent) {
            res.json({
              message: "Item moved successfully",
              oldPath,
              newPath,
              toast: {
                type: "success",
                message: `Item moved: ${oldPath} -> ${newPath}`,
              },
            });
          }
          return;
        }

        if (code !== 0) {
          ctx.log.error(
            `SSH moveItem command failed with code ${code}: ${errorData.replace(/\n/g, " ").trim()}`,
          );
          if (!res.headersSent) {
            return res.status(422).json({
              error: `Command failed: ${errorData}`,
              toast: { type: "error", message: `Move failed: ${errorData}` },
            });
          }
          return;
        }

        if (!res.headersSent) {
          res.json({
            message: "Item moved successfully",
            oldPath,
            newPath,
            toast: {
              type: "success",
              message: `Item moved: ${oldPath} -> ${newPath}`,
            },
          });
        }
      });

      stream.on("error", (streamErr) => {
        clearTimeout(commandTimeout);
        ctx.log.error("SSH moveItem stream error:", streamErr);
        if (!res.headersSent) {
          sendRemoteFailure(res, "Stream error", streamErr);
        }
      });
    });
  });
}
