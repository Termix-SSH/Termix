import type { Express } from "express";
import {
  execBuffer,
  getLiveSessionSftp,
  shellFolder,
  type SSHSession,
} from "./session.js";
import { modeToPermissions } from "./utils.js";
import { sendRemoteFailure } from "./error-message.js";
import { shellQuote } from "../../../types/shell-quote.js";
import { openSession, type SessionDeps } from "./open-session.js";

const MAX_PATHS = 50;
// shortcut: one wall-clock cap per batch, partial results kept; upgrade to a cancellable job if huge trees matter.
const DU_TIMEOUT_MS = 60_000;

// Closing the channel does not stop du, so the host ends it when it can.
const LIMITED = `command -v timeout >/dev/null 2>&1 && exec timeout ${DU_TIMEOUT_MS / 1000} sh -c "$0" sh "$@"; exec sh -c "$0" sh "$@"`;

function duCommand(flag: string, paths: string[], listing: boolean): string {
  // A listing asks by itself, so it leaves other mounted disks alone.
  const script = listing
    ? `for p; do [ "$(stat -c %d -- "$p" 2>/dev/null)" = "$(stat -c %d -- "$p/.." 2>/dev/null)" ] && du -x ${flag} -- "$p"; done`
    : `du ${flag} -- "$@"`;
  return `sh -c ${[LIMITED, script, ...paths].map(shellQuote).join(" ")} 2>/dev/null`;
}

/** Sizes in bytes. GNU du first (apparent size), then POSIX -k (disk blocks). */
async function folderSizes(
  session: SSHSession,
  paths: string[],
  listing: boolean,
): Promise<Record<string, number>> {
  const sizes: Record<string, number> = {};
  const deadline = Date.now() + DU_TIMEOUT_MS;
  for (const [flag, unit] of [
    ["-sb", 1],
    ["-sk", 1024],
  ] as const) {
    const todo = paths.filter((p) => sizes[p] === undefined);
    const left = deadline - Date.now();
    if (todo.length === 0 || left <= 0) break;
    const result = await Promise.race([
      execBuffer(session, duCommand(flag, todo, listing), 1 << 20),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), left)),
    ]);
    if (!result) break;
    for (const line of result.stdout.toString("utf8").split("\n")) {
      const m = /^(\d+)\t(.+)$/.exec(line);
      if (m && todo.includes(m[2])) sizes[m[2]] = Number(m[1]) * unit;
    }
  }
  return sizes;
}

export function registerPropertiesRoutes(
  app: Express,
  deps: SessionDeps,
): void {
  const { ctx } = deps;

  /**
   * @openapi
   * /plugin-api/file-manager/dirSizes:
   *   post:
   *     summary: Folder sizes
   *     description: Total size in bytes of each folder, measured with du. A folder that could not be measured is left out.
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
   *               paths:
   *                 type: array
   *                 items:
   *                   type: string
   *               listing:
   *                 type: boolean
   *                 description: Skip folders on other mounted disks.
   *     responses:
   *       200:
   *         description: Map of folder path to size in bytes.
   *       400:
   *         description: Missing parameters or SSH connection not established.
   */
  app.post("/dirSizes", async (req, res) => {
    const { sessionId, paths, listing } = req.body ?? {};
    const session = openSession(deps, sessionId, res);
    if (!session) return;
    if (
      !Array.isArray(paths) ||
      paths.length === 0 ||
      paths.length > MAX_PATHS ||
      paths.some((p) => typeof p !== "string" || !p)
    ) {
      return res.status(400).json({ error: "paths must be 1-50 strings" });
    }
    try {
      res.json({ sizes: await folderSizes(session, paths, listing === true) });
    } catch (error) {
      ctx.log.error("dirSizes failed", error);
      res.status(500).json({ error: "Failed to measure folders" });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/shellPath:
   *   post:
   *     summary: Where the shell has a folder
   *     description: The path a terminal needs for a folder shown over SFTP. They differ on hosts like Synology, everywhere else it is the same path.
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
   *     responses:
   *       200:
   *         description: The path for the shell.
   *       400:
   *         description: Missing parameters or SSH connection not established.
   */
  app.post("/shellPath", async (req, res) => {
    const { sessionId, path } = req.body ?? {};
    const session = openSession(deps, sessionId, res);
    if (!session) return;
    if (typeof path !== "string" || !path) {
      return res.status(400).json({ error: "Path is required" });
    }
    res.json({ path: await shellFolder(session, path) });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/properties:
   *   post:
   *     summary: File or folder properties
   *     description: Type, size, times, permissions and owner of one path.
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
   *     responses:
   *       200:
   *         description: The properties.
   *       400:
   *         description: Missing parameters or SSH connection not established.
   *       500:
   *         description: Failed to read the properties.
   */
  app.post("/properties", async (req, res) => {
    const { sessionId, path } = req.body ?? {};
    const session = openSession(deps, sessionId, res);
    if (!session) return;
    if (typeof path !== "string" || !path) {
      return res.status(400).json({ error: "Path is required" });
    }
    try {
      const sftp = await getLiveSessionSftp(session);
      const lstat = await new Promise<import("ssh2").Stats>((resolve, reject) =>
        sftp.lstat(path, (err, s) => (err ? reject(err) : resolve(s))),
      );
      const isLink = modeToPermissions(lstat.mode).startsWith("l");
      let stats = lstat;
      let linkTarget: string | undefined;
      if (isLink) {
        linkTarget = await new Promise<string | undefined>((resolve) =>
          sftp.readlink(path, (err, t) => resolve(err ? undefined : t)),
        );
        stats = await new Promise<import("ssh2").Stats>((resolve) =>
          sftp.stat(path, (err, s) => resolve(err ? lstat : s)),
        );
      }
      const isDirectory = modeToPermissions(stats.mode).startsWith("d");

      // Owner names and creation time need GNU stat; the numeric ids stand in without it.
      let owner: string | undefined;
      let group: string | undefined;
      let created: number | undefined;
      const named = await execBuffer(
        session,
        `stat -c '%U\t%G\t%W' -- ${shellQuote(path)} 2>/dev/null`,
        4096,
      );
      const parts = named.stdout.toString("utf8").trim().split("\t");
      if (named.code === 0 && parts.length === 3) {
        owner = parts[0];
        group = parts[1];
        const born = Number(parts[2]);
        if (born > 0) created = born;
      }

      res.json({
        path,
        name: path.split("/").filter(Boolean).pop() || path,
        type: isLink ? "link" : isDirectory ? "directory" : "file",
        targetIsDirectory: isLink ? isDirectory : undefined,
        linkTarget,
        size: stats.size,
        modified: stats.mtime,
        accessed: stats.atime,
        created,
        permissions: modeToPermissions(lstat.mode),
        octal: (lstat.mode & 0o7777).toString(8).padStart(3, "0"),
        uid: stats.uid,
        gid: stats.gid,
        owner,
        group,
      });
    } catch (error) {
      ctx.log.error("properties failed", error);
      sendRemoteFailure(res, "Failed to read properties", error);
    }
  });
}
