import type { Express, Response } from "express";
import type { SFTPWrapper } from "ssh2";
import {
  getSessionSftp,
  isSftpUnavailable,
  type SSHSession,
} from "./session.js";
import { answerWithCommand } from "./exec-collected.js";
import {
  isEntryName,
  joinPath,
  openSession,
  type SessionDeps,
} from "./open-session.js";
import {
  promisifySftpClose,
  promisifySftpOpen,
  SFTP_OPEN_CREATE,
} from "./sftp-promisify.js";
import { ensureDirectoryTreeSftp } from "./transfer-sftp-dir.js";
import {
  assertNoLinksBelow,
  buildLinkGuardCommand,
  UploadGuardError,
} from "./upload-guard.js";
import { canRetryWithSudo } from "./sudo-write-stream.js";
import { NameTakenError, renameToFree } from "./upload-parts.js";
import { buildTransferCommand } from "./operation-commands.js";

import { sendRemoteFailure } from "./error-message.js";
import { shellQuote } from "../../../types/shell-quote.js";

/** Making, renaming and moving files and folders. */
export function registerFileEntryRoutes(
  app: Express,
  deps: SessionDeps & {
    answerIfSessionLost: (
      session: SSHSession,
      error: unknown,
      res: Response,
    ) => boolean;
  },
): void {
  const { ctx, answerIfSessionLost } = deps;

  /**
   * Answers with what `run` returns, or with why it failed. True, and no
   * answer, when a shell command has to do it: the host has no SFTP, or the
   * login was refused and there is a sudo password.
   */
  async function trySftp(
    session: SSHSession,
    res: Response,
    label: string,
    run: (sftp: SFTPWrapper) => Promise<Record<string, unknown>>,
  ): Promise<boolean> {
    let opened = false;
    try {
      const sftp = await getSessionSftp(session);
      opened = true;
      res.json(await run(sftp));
    } catch (error) {
      if (answerIfSessionLost(session, error, res)) return false;
      if (!opened && !session.usedSftp && isSftpUnavailable(error)) return true;
      if (canRetryWithSudo(session, error)) return true;
      if (error instanceof NameTakenError) {
        res.status(409).json({ error: error.message });
        return false;
      }
      const denied = (error as { code?: number })?.code === 3;
      res
        .status(denied ? 403 : 409)
        .json({ error: denied ? "Permission denied" : label });
    }
    return false;
  }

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
    const session = openSession(deps, sessionId, res);
    if (!session) return;
    if (typeof filePath !== "string" || !filePath || !isEntryName(fileName)) {
      return res.status(400).json({ error: "File path and name are required" });
    }

    const fullPath = joinPath(filePath, fileName);
    const success = {
      message: "File created successfully",
      path: fullPath,
      toast: { type: "success", message: `File created: ${fullPath}` },
    };
    const label = "Failed to create file";
    const useShell = await trySftp(session, res, label, async (sftp) => {
      const handle = await promisifySftpOpen(
        sftp,
        fullPath,
        SFTP_OPEN_CREATE,
        0o666,
      );
      await promisifySftpClose(sftp, handle);
      return success;
    });
    if (!useShell) return;
    await answerWithCommand(
      ctx,
      res,
      session,
      `touch -- ${shellQuote(fullPath)} && echo "SUCCESS"`,
      {
        label,
        failed: "File creation failed",
        denied: `Cannot create file ${fullPath}. Check directory permissions.`,
        success,
      },
    );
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
    const session = openSession(deps, sessionId, res);
    if (!session) return;
    if (!folderPath || !folderName) {
      return res
        .status(400)
        .json({ error: "Folder path and name are required" });
    }

    const fullPath = joinPath(folderPath, folderName);
    ctx.log.info(`Creating directory: ${sessionId} (${fullPath})`);
    const success = {
      message: "Folder created successfully",
      path: fullPath,
      toast: { type: "success", message: `Folder created: ${fullPath}` },
    };
    try {
      const sftp = await getSessionSftp(session);
      if (typeof uploadRoot === "string" && uploadRoot) {
        await assertNoLinksBelow(sftp, uploadRoot, fullPath, "directory");
      }
      await ensureDirectoryTreeSftp(sftp, fullPath);
      res.json(success);
    } catch (error) {
      if (error instanceof UploadGuardError) {
        return res.status(400).json({ error: error.message });
      }
      if (canRetryWithSudo(session, error)) {
        const guard = uploadRoot
          ? buildLinkGuardCommand(uploadRoot, fullPath, "directory")
          : "";
        return answerWithCommand(
          ctx,
          res,
          session,
          `${guard}mkdir -p -- ${shellQuote(fullPath)} && echo "SUCCESS"`,
          {
            label: "Failed to create folder",
            failed: "Folder creation failed",
            denied: `Cannot create folder ${fullPath}.`,
            success,
          },
        );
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
   *       409:
   *         description: The new name is taken, or the host refused it.
   *       422:
   *         description: The host refused it, the answer says why.
   *       500:
   *         description: Failed to rename item.
   */
  app.put("/renameItem", async (req, res) => {
    const { sessionId, oldPath, newName } = req.body;
    const session = openSession(deps, sessionId, res);
    if (!session) return;
    if (typeof oldPath !== "string" || !oldPath || !isEntryName(newName)) {
      return res
        .status(400)
        .json({ error: "Old path and new name are required" });
    }

    const newPath = oldPath.slice(0, oldPath.lastIndexOf("/") + 1) + newName;
    ctx.log.info(`Renaming item: ${sessionId} (${oldPath} -> ${newPath})`);
    const success = {
      message: "Item renamed successfully",
      oldPath,
      newPath,
      toast: {
        type: "success",
        message: `Item renamed: ${oldPath} -> ${newPath}`,
      },
    };
    const label = "Failed to rename item";
    const useShell = await trySftp(session, res, label, async (sftp) => {
      await renameToFree(sftp, oldPath, newPath);
      return success;
    });
    if (!useShell) return;
    await answerWithCommand(
      ctx,
      res,
      session,
      `if [ -e ${shellQuote(newPath)} ] || [ -L ${shellQuote(newPath)} ]; then echo 'Destination already exists' >&2; exit 1; fi; mv -- ${shellQuote(oldPath)} ${shellQuote(newPath)} && echo "SUCCESS"`,
      {
        label,
        failed: "Rename failed",
        denied: `Cannot rename ${oldPath}. Check file permissions.`,
        success,
      },
    );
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
    const session = openSession(deps, sessionId, res);
    if (!session) return;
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

    const success = {
      message: "Item moved successfully",
      oldPath,
      newPath,
      toast: {
        type: "success",
        message: `Item moved: ${oldPath} -> ${newPath}`,
      },
    };
    if (overwrite !== true) {
      try {
        const sftp = await getSessionSftp(session);
        await renameToFree(sftp, oldPath, newPath);
        return res.json(success);
      } catch (error) {
        if (answerIfSessionLost(session, error, res)) return;
        // Cross-filesystem moves may need the guarded shell implementation.
      }
    }

    await answerWithCommand(
      ctx,
      res,
      session,
      buildTransferCommand("move", oldPath, newPath, overwrite === true),
      {
        label: "Failed to move",
        failed: "Move failed",
        denied: `Cannot move ${oldPath}. Check file permissions.`,
        success,
        timeout: {
          ms: 60_000,
          error: "Move operation timed out. SSH connection may be unstable.",
        },
      },
    );
  });
}
