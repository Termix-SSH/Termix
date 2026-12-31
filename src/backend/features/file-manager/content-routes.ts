import { isUtf8 } from "node:buffer";
import type { Express } from "express";
import { execBuffer, execWithSudoBuffer, getSessionSftp } from "./session.js";
import { runCommand } from "./exec-collected.js";
import { openSession, type SessionDeps } from "./open-session.js";
import { promisifySftpStat } from "./sftp-promisify.js";
import { versionOf } from "./save-file.js";
import { detectBinary } from "./utils.js";

import { sendRemoteFailure } from "./error-message.js";
import {
  applyPathExpansion,
  pathExpansionWords,
  resolveHomeDirectory,
} from "./home-directory.js";
import { shellQuote } from "../../../types/shell-quote.js";

import { registerFileWriteRoutes } from "./write-routes.js";
import { registerFileUploadRoutes } from "./upload-routes.js";

const MAX_READ_SIZE = 500 * 1024 * 1024;

const isPermissionDenied = (message: string) =>
  /permission denied/i.test(message);
const isFileNotFound = (message: string) =>
  /no such file or directory|cannot access|not found/i.test(message);

export function registerFileContentRoutes(
  app: Express,
  deps: SessionDeps,
): void {
  const { ctx } = deps;

  /**
   * @openapi
   * /plugin-api/file-manager/identifySymlink:
   *   get:
   *     summary: Identify symbolic link
   *     description: Identifies the target of a symbolic link.
   *     tags:
   *       - File Manager
   *     parameters:
   *       - in: query
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: path
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Symbolic link information.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       422:
   *         description: The host refused it, the answer says why.
   *       500:
   *         description: Failed to identify symbolic link.
   */
  app.get("/identifySymlink", async (req, res) => {
    const session = openSession(deps, req.query.sessionId, res);
    if (!session) return;
    const linkPath = req.query.path as string;
    if (!linkPath) {
      return res.status(400).json({ error: "Link path is required" });
    }

    const link = shellQuote(linkPath);
    try {
      const { code, stdout, stderr } = await runCommand(
        session,
        `stat -L -c "%F" ${link} && readlink -f ${link}`,
      );
      if (code !== 0) {
        ctx.log.error(`identifySymlink exit ${code}: ${stderr.trim()}`);
        return res.status(422).json({ error: `Command failed: ${stderr}` });
      }
      const [fileType, target] = stdout.trim().split("\n");
      res.json({
        path: linkPath,
        target,
        type: fileType.toLowerCase().includes("directory")
          ? "directory"
          : "file",
      });
    } catch (error) {
      ctx.log.error("SSH identifySymlink error:", error as Error);
      sendRemoteFailure(res, "Failed to read link", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/resolvePath:
   *   get:
   *     summary: Resolve a path with environment variables
   *     description: Expands environment variables and ~ in a path via the SSH session.
   *     tags:
   *       - File Manager
   *     parameters:
   *       - in: query
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: path
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The resolved absolute path.
   *       400:
   *         description: Missing required parameters.
   *       500:
   *         description: Failed to resolve path.
   */
  app.get("/resolvePath", async (req, res) => {
    const session = openSession(deps, req.query.sessionId, res);
    if (!session) return;
    const rawPath = req.query.path as string;
    if (!rawPath) {
      return res.status(400).json({ error: "Path is required" });
    }

    try {
      // "~" is the SFTP login folder, which also knows chroots; ~user and
      // $VAR need the shell.
      const ownHome = rawPath === "~" || rawPath.startsWith("~/");
      const home = ownHome
        ? await resolveHomeDirectory(session).catch(() => null)
        : null;
      const words = pathExpansionWords(rawPath);
      const values = new Map<string, string>();
      if (words.length) {
        const answer = await runCommand(
          session,
          `printf '%s\\n' ${words.join(" ")}`,
        ).catch(() => null);
        const lines = answer?.code === 0 ? answer.stdout.split("\n") : [];
        if (lines.length > words.length)
          words.forEach((word, i) => values.set(word, lines[i]));
      }
      res.json({ resolvedPath: applyPathExpansion(rawPath, home, values) });
    } catch (error) {
      ctx.log.error("SSH resolvePath error:", error as Error);
      if (!res.headersSent) res.json({ resolvedPath: rawPath });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/readFile:
   *   get:
   *     summary: Read a file
   *     description: Reads the content of a file from the remote host.
   *     tags:
   *       - File Manager
   *     parameters:
   *       - in: query
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: path
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The content of the file, and its version for writeFile's expected.
   *       400:
   *         description: Missing required parameters or file too large.
   *       404:
   *         description: File not found.
   *       422:
   *         description: The host refused it, the answer says why.
   *       500:
   *         description: Failed to read file.
   */
  app.get("/readFile", async (req, res) => {
    const { sessionId } = req.query;
    const session = openSession(deps, sessionId, res);
    if (!session) return;
    const filePath = req.query.path as string;
    if (!filePath) {
      return res.status(400).json({ error: "File path is required" });
    }
    ctx.log.info(`Reading file: ${sessionId} (${filePath})`);

    const tooLarge = (error: string, fileSize?: number) =>
      res
        .status(400)
        .json({ error, fileSize, maxSize: MAX_READ_SIZE, tooLarge: true });
    let version: string | undefined;
    const sendContent = (content: Buffer) => {
      const encoding =
        detectBinary(content) ||
        (req.query.preserveBytes === "true" && !isUtf8(content))
          ? "base64"
          : "utf8";
      return res.json({
        path: filePath,
        content: content.toString(encoding),
        encoding,
        version,
      });
    };

    try {
      try {
        const sftp = await getSessionSftp(session);
        const stats = await promisifySftpStat(sftp, filePath);
        if (!stats.isFile()) {
          return res.status(400).json({ error: "Path is not a regular file" });
        }
        const overLimit = () =>
          tooLarge(
            "File exceeds the editor read limit. Use download instead.",
            stats.size,
          );
        if (stats.size > MAX_READ_SIZE) return overLimit();
        version = versionOf(stats);

        const chunks: Buffer[] = [];
        let bytes = 0;
        for await (const chunk of sftp.createReadStream(filePath)) {
          bytes += chunk.length;
          if (bytes > MAX_READ_SIZE) return overLimit();
          // The caller gave up, like a thumbnail of a folder that was left.
          if (res.closed) return;
          chunks.push(chunk);
        }
        return sendContent(Buffer.concat(chunks, bytes));
      } catch (error) {
        if ((error as { code?: number }).code === 2) {
          return res
            .status(404)
            .json({ error: "File not found", fileNotFound: true });
        }
        // Sudo and shell-only hosts use the guarded shell path below.
      }

      /** Runs as the SSH user, then with sudo when that was denied. */
      const run = async (
        command: string,
        sudoCommand: string,
        max?: number,
      ) => {
        const reason = (r: { stderr: string; stdout: Buffer }) =>
          r.stderr || r.stdout.toString("utf8");
        let result = await execBuffer(session, command, max);
        if (
          result.code !== 0 &&
          session.sudoPassword &&
          isPermissionDenied(reason(result))
        ) {
          result = await execWithSudoBuffer(
            session,
            sudoCommand,
            session.sudoPassword,
            max,
          );
        }
        return { ...result, error: result.code === 0 ? "" : reason(result) };
      };
      const refuse = (what: string, error: string) => {
        const missing = isFileNotFound(error);
        const denied = isPermissionDenied(error);
        ctx.log.error(`${what}: ${error.trim()}`);
        return res.status(missing ? 404 : denied ? 403 : 422).json({
          error: `${what}: ${error}`,
          fileNotFound: missing,
          needsSudo: denied,
        });
      };

      const file = shellQuote(filePath);
      const size = await run(
        `stat -c%s ${file} 2>/dev/null || wc -c < ${file}`,
        `stat -c%s ${file}`,
      );
      if (size.code !== 0) return refuse("Cannot check file size", size.error);
      const fileSize = parseInt(size.stdout.toString("utf8").trim(), 10);
      if (isNaN(fileSize)) {
        ctx.log.error(`Invalid file size response: ${size.stdout}`);
        return res.status(500).json({ error: "Cannot determine file size" });
      }
      if (fileSize > MAX_READ_SIZE) {
        return tooLarge(
          `File too large to open in editor. Maximum size is ${MAX_READ_SIZE / 1024 / 1024}MB, file is ${(fileSize / 1024 / 1024).toFixed(2)}MB. Use download instead.`,
          fileSize,
        );
      }

      const content = await run(`cat ${file}`, `cat ${file}`, MAX_READ_SIZE);
      if (content.exceededLimit) {
        return tooLarge(
          `File grew beyond the ${MAX_READ_SIZE / 1024 / 1024}MB read limit`,
        );
      }
      if (content.code !== 0) return refuse("Command failed", content.error);
      return sendContent(content.stdout);
    } catch (error) {
      ctx.log.error("SSH readFile error:", error as Error);
      return sendRemoteFailure(res, "Failed to read file", error);
    }
  });

  registerFileWriteRoutes(app, deps);
  registerFileUploadRoutes(app, deps);
}
