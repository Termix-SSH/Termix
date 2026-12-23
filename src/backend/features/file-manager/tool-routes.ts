/**
 * Permissions and owner for a folder, symbolic links and checksums.
 */
import crypto from "node:crypto";
import path from "node:path";
import type { Express, Request, Response } from "express";
import type { SFTPWrapper, Stats } from "ssh2";
import { jobs } from "../../jobs/jobs.js";
import { shellQuote } from "../../../types/shell-quote.js";
import { collectExec } from "../shared/exec.js";
import { isWindowsSftpPath } from "../shared/sftp-paths.js";
import type { FeatureContext } from "../types.js";
import {
  checksumOverSftp,
  checksumWork,
  isAlgorithm,
  parseChecksum,
  type Algorithm,
} from "./checksum.js";
import { allowedOnHost } from "./host-access.js";
import { NoShellError, runStreamScript } from "./run-script.js";
import { stoppableScript } from "./search-scripts.js";
import {
  execChannel,
  getSessionSftp,
  isSftpUnavailable,
  sftpWithin,
  type SSHSession,
} from "./session.js";
import { sftpLink, type LinkCalls } from "./sftp-link.js";
import {
  changeTreeWork,
  parseChangeLine,
  treeCountWork,
  treeGuardWork,
  treeProblem,
  type ChangeLine,
  type TreeChange,
} from "./tree-scripts.js";

const SFTP_CALL_TIMEOUT_MS = 30_000;
const MAX_ERRORS = 20;

function call<T>(
  run: (done: (error: Error | undefined | null, value?: T) => void) => void,
): Promise<T> {
  return sftpWithin(
    new Promise<T>((resolve, reject) => {
      run((error, value) => (error ? reject(error) : resolve(value as T)));
    }),
    SFTP_CALL_TIMEOUT_MS,
    "SFTP request",
  );
}

/** Calls onLine for each full line a script prints. */
function lines(onLine: (line: ChangeLine) => void) {
  let rest = "";
  return (chunk: Buffer) => {
    const parts = (rest + chunk.toString("utf8")).split("\n");
    rest = parts.pop()!;
    for (const part of parts) {
      const parsed = parseChangeLine(part);
      if (parsed) onLine(parsed);
    }
    // A refused sudo password ends in a NUL, not a whole line.
    if (rest.startsWith("SUDO")) onLine({ kind: "sudo" });
  };
}

/** Why a folder script stopped before doing anything. */
function refusal(res: Response, line: ChangeLine): boolean {
  if (line.kind === "link") {
    res.status(400).json({
      error: "This is a link. Open it and choose the folder it points to",
      code: "link",
    });
  } else if (line.kind === "system") {
    res.status(409).json({
      error: "Type the folder name to change a system folder",
      code: "system",
      path: line.path,
    });
  } else if (line.kind === "denied") {
    res.status(403).json({ error: "Permission denied", code: "denied" });
  } else if (line.kind === "sudo") {
    res.status(403).json({ error: "Sudo was refused", code: "sudo" });
  } else if (line.kind === "missing") {
    res.status(404).json({ error: "Not found", code: "missing" });
  } else return false;
  return true;
}

/** Aborts when the browser gives up on the request. */
function abortWithRequest(res: Response): AbortController {
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });
  return controller;
}

/** Where a link should point, as chosen: from its folder or from "/". */
export function linkTarget(
  folder: string,
  target: string,
  relative: boolean,
): string {
  if (relative) {
    return path.posix.isAbsolute(target)
      ? path.posix.relative(folder, target) || "."
      : target;
  }
  return path.posix.isAbsolute(target)
    ? target
    : path.posix.resolve(folder, target);
}

const goodPath = (value: unknown): value is string =>
  typeof value === "string" && value.startsWith("/") && !value.includes("\0");

export function registerToolRoutes(
  app: Express,
  {
    ctx,
    sshSessions,
  }: { ctx: FeatureContext; sshSessions: Record<string, SSHSession> },
): void {
  async function usable(
    req: Request,
    res: Response,
    level?: "view" | "edit",
  ): Promise<SSHSession | null> {
    const sessionId = String(req.body?.sessionId ?? "");
    const session = sshSessions[sessionId];
    if (!sessionId || !session?.isConnected) {
      res.status(400).json({ error: "SSH connection not established" });
      return null;
    }
    if (level && !(await allowedOnHost(ctx, session.hostId, level, res)))
      return null;
    session.lastActive = Date.now();
    return session;
  }

  const hostIds = (session: SSHSession) =>
    session.hostId && session.hostId > 0 ? [session.hostId] : [];

  /**
   * The first thing a folder script says, or null when it said nothing.
   * Undefined once the request is answered because no commands run here.
   */
  async function firstLine(
    session: SSHSession,
    res: Response,
    work: string,
  ): Promise<ChangeLine | null | undefined> {
    let answer: ChangeLine | null = null;
    const read = lines((line) => {
      if (line.kind !== "error") answer ??= line;
    });
    try {
      await runStreamScript(session, stoppableScript(work), {
        signal: abortWithRequest(res).signal,
        onData: (chunk) => {
          read(chunk);
          return answer !== null;
        },
      });
    } catch (error) {
      if (!(error instanceof NoShellError)) throw error;
      res
        .status(409)
        .json({ error: "This host does not run commands", code: "noShell" });
      return undefined;
    }
    return answer;
  }

  /**
   * @openapi
   * /plugin-api/file-manager/treeCount:
   *   post:
   *     summary: Count what is in a folder
   *     description: Folders, files and links under a folder, on the same file system and without following links.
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
   *       200: { description: folders, files and links. }
   *       400: { description: Bad session or path, or the path is a link. }
   *       403: { description: Session or host access denied. }
   */
  app.post("/treeCount", async (req, res) => {
    const session = await usable(req, res, "view");
    if (!session) return;
    const folder = req.body?.path;
    if (!goodPath(folder) || isWindowsSftpPath(folder)) {
      return res.status(400).json({ error: "A full path is required" });
    }
    const found = await firstLine(session, res, treeCountWork(folder));
    if (found === undefined) return;
    if (found?.kind === "count") {
      const { folders, files, links } = found;
      return res.json({ folders, files, links });
    }
    if (found && refusal(res, found)) return;
    res.status(409).json({ error: "Could not count the folder" });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/changeTree:
   *   post:
   *     summary: Change permissions and owner, also of everything inside
   *     description: Runs as a job. Links are not followed and other file systems are not entered. "/" and system folders need their name in confirmName. Needs edit access on a shared host.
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
   *               recursive: { type: boolean }
   *               items: { type: string, enum: [files, folders, both] }
   *               mode: { type: string, description: Three octal digits. }
   *               smartExecute: { type: boolean, description: Execute for folders and programs only. }
   *               owner: { type: string }
   *               group: { type: string }
   *               total: { type: integer, description: The count, for progress. }
   *               confirmName: { type: string }
   *     responses:
   *       200: { description: How many were changed and the first errors. }
   *       400: { description: Bad request, or the path is a link. }
   *       403: { description: Session or host access denied. }
   *       409: { description: A system folder without its name typed, or no shell. }
   */
  app.post("/changeTree", async (req, res) => {
    const session = await usable(req, res, "edit");
    if (!session) return;
    const change: TreeChange = {
      path: req.body?.path,
      recursive: req.body?.recursive === true,
      items: req.body?.items ?? "both",
      mode: req.body?.mode || undefined,
      smartExecute: req.body?.smartExecute === true,
      owner: req.body?.owner || undefined,
      group: req.body?.group || undefined,
      confirmName: req.body?.confirmName || undefined,
    };
    const problem = treeProblem(change);
    if (problem) return res.status(400).json({ error: problem });
    if (isWindowsSftpPath(change.path)) {
      return res
        .status(400)
        .json({ error: "Windows hosts have no permissions to change" });
    }

    // Checked before the job starts: asking for a name is not a failed job.
    const checked = await firstLine(
      session,
      res,
      treeGuardWork(change.path, change.confirmName ?? ""),
    );
    if (checked === undefined) return;
    if (checked && refusal(res, checked)) return;

    const total = Number(req.body?.total) > 0 ? Number(req.body.total) : null;
    const controller = new AbortController();
    const job = jobs.start({
      ownerId: ctx.currentActor()!,
      featureId: "file-manager",
      kind: "file-permissions",
      hostIds: hostIds(session),
      title: {
        key: "jobs.title.permissions",
        params: { name: path.posix.basename(change.path) || "/" },
      },
      stop: () => controller.abort(),
    });
    let changed = 0;
    let failed = 0;
    let finished = false;
    let stoppedBy: ChangeLine | null = null;
    const errors: string[] = [];
    const read = lines((line) => {
      if (line.kind === "done") {
        changed += line.count;
        job.update({
          progress: {
            done: changed,
            total: total ?? undefined,
            unit: "items",
          },
          percent: total ? (100 * changed) / total : null,
        });
      } else if (line.kind === "error") {
        failed++;
        if (errors.length < MAX_ERRORS) errors.push(line.text.slice(0, 300));
      } else if (line.kind === "end") finished = true;
      else stoppedBy ??= line;
    });

    session.activeOperations++;
    try {
      ctx.log.info(
        `Changing permissions or owner of ${change.path} (recursive=${change.recursive})`,
      );
      await runStreamScript(session, stoppableScript(changeTreeWork(change)), {
        signal: controller.signal,
        onData: (chunk) => {
          read(chunk);
          return finished || stoppedBy !== null;
        },
      });
    } catch (error) {
      job.fail({ key: "jobs.detail.changeFailed" });
      if (!(error instanceof NoShellError)) throw error;
      return res
        .status(409)
        .json({ error: "This host does not run commands", code: "noShell" });
    } finally {
      session.activeOperations--;
    }

    const refused = stoppedBy as ChangeLine | null;
    if (refused) {
      job.fail({ key: "jobs.detail.changeFailed" });
      if (refusal(res, refused)) return;
    }
    const cancelled = controller.signal.aborted;
    if (cancelled) job.stopped();
    else if (failed > 0 || !finished)
      job.fail({ key: "jobs.detail.changeFailed" });
    else job.done();
    res.json({ changed, failed, errors, cancelled });
  });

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
    const session = await usable(req, res);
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
      // Swaps the link in one step where the server can.
      await call<void>((done) => {
        try {
          sftp.ext_openssh_rename(temp, link, done);
        } catch (error) {
          done(error as Error);
        }
      }).catch(async () => {
        await call<void>((done) => sftp.unlink(link, done));
        await call<void>((done) => sftp.rename(temp, link, done));
      });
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
    const session = await usable(req, res, "edit");
    if (!session) return;
    const { folder, name, target, relative } = req.body ?? {};
    if (
      !goodPath(folder) ||
      typeof name !== "string" ||
      !name ||
      name === "." ||
      name === ".." ||
      /[/\0]/.test(name) ||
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
    const session = await usable(req, res, "edit");
    if (!session) return;
    const { target, relative } = req.body ?? {};
    const link = req.body?.path;
    if (
      !goodPath(link) ||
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

  /** The hash from the host's tool, or null when it has none. */
  async function checksumByTool(
    session: SSHSession,
    file: string,
    algorithm: Algorithm,
    signal: AbortSignal,
  ): Promise<string | null | "denied"> {
    if (isWindowsSftpPath(file)) return null;
    let output = "";
    try {
      await runStreamScript(
        session,
        stoppableScript(checksumWork(file, algorithm)),
        {
          signal,
          onData: (chunk) => {
            output = (output + chunk.toString("utf8")).slice(-2000);
            return output.includes("END\n") || output.startsWith("SUDO");
          },
        },
      );
    } catch (error) {
      if (error instanceof NoShellError) return null;
      throw error;
    }
    if (output.startsWith("DENIED")) return "denied";
    return parseChecksum(output, algorithm);
  }

  /**
   * @openapi
   * /plugin-api/file-manager/checksum:
   *   post:
   *     summary: A file's SHA-256, SHA-1 or MD5
   *     description: Runs as a job. The host's own tool is used when it has one, else the file is read over SFTP.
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
   *               algorithm: { type: string, enum: [sha256, sha1, md5] }
   *     responses:
   *       200: { description: checksum, algorithm and whether the host worked it out. }
   *       400: { description: Bad session, path or algorithm. }
   *       403: { description: Session access denied or the file cannot be read. }
   */
  app.post("/checksum", async (req, res) => {
    const session = await usable(req, res);
    if (!session) return;
    const file = req.body?.path;
    const algorithm = req.body?.algorithm;
    if (
      typeof file !== "string" ||
      !(file.startsWith("/") || isWindowsSftpPath(file)) ||
      file.includes("\0") ||
      !isAlgorithm(algorithm)
    ) {
      return res
        .status(400)
        .json({ error: "A full path and an algorithm are required" });
    }
    const controller = abortWithRequest(res);
    const job = jobs.start({
      ownerId: ctx.currentActor()!,
      featureId: "file-manager",
      kind: "file-checksum",
      hostIds: hostIds(session),
      title: {
        key: "jobs.title.checksum",
        params: { name: path.posix.basename(file) },
      },
      stop: () => controller.abort(),
    });
    session.activeOperations++;
    try {
      let checksum = await checksumByTool(
        session,
        file,
        algorithm,
        controller.signal,
      );
      if (checksum === "denied") {
        job.fail({ key: "jobs.detail.checksumFailed" });
        return res.status(403).json({ error: "Permission denied" });
      }
      const onHost = checksum !== null;
      if (!checksum && !controller.signal.aborted) {
        const sftp = await getSessionSftp(session);
        const { size } = await call<Stats>((done) => sftp.stat(file, done));
        let last = 0;
        checksum = await checksumOverSftp(
          sftp,
          file,
          algorithm,
          controller.signal,
          (read) => {
            if (Date.now() - last < 500) return;
            last = Date.now();
            job.update({
              progress: { done: read, total: size, unit: "bytes" },
              percent: size ? (100 * read) / size : null,
            });
          },
        );
      }
      if (controller.signal.aborted) {
        job.stopped();
        return res.status(409).json({ error: "Cancelled", code: "cancelled" });
      }
      job.done();
      res.json({ checksum, algorithm, onHost });
    } catch {
      if (controller.signal.aborted) {
        job.stopped();
        return res.status(409).json({ error: "Cancelled", code: "cancelled" });
      }
      job.fail({ key: "jobs.detail.checksumFailed" });
      res.status(409).json({ error: "Could not read the file" });
    } finally {
      session.activeOperations--;
    }
  });
}
