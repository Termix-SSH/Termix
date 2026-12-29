import crypto from "node:crypto";
import path from "node:path";
import type { Express, Response } from "express";
import type { SFTPWrapper, Stats } from "ssh2";
import { shellQuote } from "../../../types/shell-quote.js";
import { collectExec } from "../shared/exec.js";
import { isEntryName, isFullPath } from "./open-session.js";
import {
  execChannel,
  getSessionSftp,
  isSftpUnavailable,
  type SSHSession,
} from "./session.js";
import { sftpLink, type LinkCalls } from "./sftp-link.js";
import { call, toolSession, type ToolDeps } from "./tool-session.js";
import { replaceFile } from "./upload-parts.js";

/** Where a link should point, as chosen: from its folder or from "/". */
function linkTarget(folder: string, target: string, relative: boolean): string {
  if (relative) {
    return path.posix.isAbsolute(target)
      ? path.posix.relative(folder, target) || "."
      : target;
  }
  return path.posix.isAbsolute(target)
    ? target
    : path.posix.resolve(folder, target);
}

/** ln on the host, for hosts whose SFTP is off. */
async function linkByShell(
  session: SSHSession,
  target: string,
  link: string,
  replace: boolean,
): Promise<void> {
  const command = `ln ${replace ? "-sfn" : "-s"} -- ${shellQuote(target)} ${shellQuote(link)}`;
  const result = await collectExec(
    (value, callback) => execChannel(session, value, callback),
    `sh -c ${shellQuote(replace ? `[ -L ${shellQuote(link)} ] && ${command}` : `[ ! -e ${shellQuote(link)} ] && ${command}`)}`,
  );
  if (result.code !== 0) throw new Error(result.stderr || "ln failed");
}

const linkCalls = (sftp: SFTPWrapper): LinkCalls => ({
  symlink: (target, link) =>
    call<void>((done) => sftp.symlink(target, link, done)),
  readlink: (link) => call<string>((done) => sftp.readlink(link, done)),
  exists: (file) =>
    call<Stats>((done) => sftp.lstat(file, done)).then(
      () => true,
      () => false,
    ),
  unlink: (file) => call<void>((done) => sftp.unlink(file, done)),
});

async function replaceLink(
  sftp: SFTPWrapper,
  target: string,
  link: string,
): Promise<void> {
  const temp = `${link}.termix-${crypto.randomBytes(6).toString("hex")}`;
  await sftpLink(linkCalls(sftp), target, temp);
  try {
    await replaceFile(sftp, temp, link);
  } catch (error) {
    await call<void>((done) => sftp.unlink(temp, done)).catch(() => {});
    throw error;
  }
}

async function writeLink(
  session: SSHSession,
  res: Response,
  target: string,
  link: string,
  replace: boolean,
) {
  let sftp: SFTPWrapper;
  try {
    sftp = await getSessionSftp(session);
  } catch (error) {
    if (session.usedSftp || !isSftpUnavailable(error)) throw error;
    try {
      await linkByShell(session, target, link, replace);
      return res.json({ path: link, target });
    } catch {
      return res.status(409).json({ error: "Could not write the link" });
    }
  }
  const existing = await call<Stats>((done) => sftp.lstat(link, done)).catch(
    () => null,
  );
  if (replace && !existing?.isSymbolicLink()) {
    return res.status(400).json({ error: "This is not a link" });
  }
  if (!replace && existing) {
    return res
      .status(409)
      .json({ error: "Something with this name is already there" });
  }
  try {
    if (replace) await replaceLink(sftp, target, link);
    else await sftpLink(linkCalls(sftp), target, link);
  } catch (error) {
    const denied = (error as { code?: number })?.code === 3;
    return res.status(denied ? 403 : 409).json({
      error: denied ? "Permission denied" : "Could not write the link",
    });
  }
  res.json({ path: link, target });
}

/** Symbolic links: where one points, making one and changing one. */
export function registerLinkRoutes(app: Express, deps: ToolDeps): void {
  /**
   * @openapi
   * /plugin-api/file-manager/readLink:
   *   post:
   *     summary: Where a symbolic link points
   *     tags: [File Manager]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               sessionId: { type: string }
   *               path: { type: string }
   *     responses:
   *       200: { description: target and whether it is broken. }
   *       400: { description: Bad session, or not a link. }
   *       403: { description: Session access denied. }
   */
  app.post("/readLink", async (req, res) => {
    const session = await toolSession(deps, req, res);
    if (!session) return;
    const link = req.body?.path;
    if (typeof link !== "string" || !link || link.includes("\0")) {
      return res.status(400).json({ error: "A path is required" });
    }
    try {
      const sftp = await getSessionSftp(session);
      const target = await call<string>((done) => sftp.readlink(link, done));
      const broken = await call<Stats>((done) => sftp.stat(link, done)).then(
        () => false,
        () => true,
      );
      res.json({ target, broken });
    } catch {
      res.status(400).json({ error: "This is not a link that can be read" });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/createLink:
   *   post:
   *     summary: Create a symbolic link
   *     description: Needs edit access on a shared host.
   *     tags: [File Manager]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               sessionId: { type: string }
   *               folder: { type: string }
   *               name: { type: string }
   *               target: { type: string }
   *               relative: { type: boolean }
   *     responses:
   *       200: { description: The new path and what was written in it. }
   *       400: { description: Bad session, name or target. }
   *       403: { description: Session or host access denied. }
   *       409: { description: Something is already there. }
   */
  app.post("/createLink", async (req, res) => {
    const session = await toolSession(deps, req, res, "edit");
    if (!session) return;
    const { folder, name, target, relative } = req.body ?? {};
    if (
      !isFullPath(folder) ||
      !isEntryName(name) ||
      typeof target !== "string" ||
      !target ||
      target.includes("\0")
    ) {
      return res
        .status(400)
        .json({ error: "A folder, a name and a target are required" });
    }
    await writeLink(
      session,
      res,
      linkTarget(folder, target, relative === true),
      path.posix.join(folder, name),
      false,
    );
  });

  /**
   * @openapi
   * /plugin-api/file-manager/editLink:
   *   post:
   *     summary: Change where a symbolic link points
   *     description: Needs edit access on a shared host.
   *     tags: [File Manager]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               sessionId: { type: string }
   *               path: { type: string }
   *               target: { type: string }
   *               relative: { type: boolean }
   *     responses:
   *       200: { description: The path and what was written in it. }
   *       400: { description: Bad session or target, or not a link. }
   *       403: { description: Session or host access denied. }
   */
  app.post("/editLink", async (req, res) => {
    const session = await toolSession(deps, req, res, "edit");
    if (!session) return;
    const { target, relative } = req.body ?? {};
    const link = req.body?.path;
    if (
      !isFullPath(link) ||
      typeof target !== "string" ||
      !target ||
      target.includes("\0")
    ) {
      return res
        .status(400)
        .json({ error: "A link and a target are required" });
    }
    await writeLink(
      session,
      res,
      linkTarget(path.posix.dirname(link), target, relative === true),
      link,
      true,
    );
  });
}
