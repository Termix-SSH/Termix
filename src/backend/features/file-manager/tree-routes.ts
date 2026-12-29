/**
 * Permissions and owner for a folder and everything in it.
 */
import path from "node:path";
import type { Express, Request, Response } from "express";
import { jobs } from "../../jobs/jobs.js";
import { isWindowsSftpPath } from "../shared/sftp-paths.js";
import { isFullPath } from "./open-session.js";
import { NoShellError, runStreamScript } from "./run-script.js";
import { stoppableScript } from "./search-scripts.js";
import type { SSHSession } from "./session.js";
import {
  abortWithRequest,
  hostIdsOf,
  toolSession,
  type ToolDeps,
} from "./tool-session.js";
import {
  changeTreeWork,
  parseChangeLine,
  treeCountWork,
  treeGuardWork,
  treeProblem,
  type ChangeLine,
  type TreeChange,
} from "./tree-scripts.js";

const MAX_ERRORS = 20;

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

const sendNoShell = (res: Response) =>
  res
    .status(409)
    .json({ error: "This host does not run commands", code: "noShell" });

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
    sendNoShell(res);
    return undefined;
  }
  return answer;
}

/** The change a request asks for, or null once it answered why not. */
function readChange(req: Request, res: Response): TreeChange | null {
  const body = req.body ?? {};
  const change: TreeChange = {
    path: body.path,
    recursive: body.recursive === true,
    items: body.items ?? "both",
    mode: body.mode || undefined,
    smartExecute: body.smartExecute === true,
    owner: body.owner || undefined,
    group: body.group || undefined,
    confirmName: body.confirmName || undefined,
  };
  const problem =
    treeProblem(change) ??
    (isWindowsSftpPath(change.path)
      ? "Windows hosts have no permissions to change"
      : null);
  if (!problem) return change;
  res.status(400).json({ error: problem });
  return null;
}

interface ChangeRun {
  changed: number;
  failed: number;
  finished: boolean;
  /** Why the script stopped before doing anything. */
  stoppedBy: ChangeLine | null;
  errors: string[];
}

/** Runs the change and counts what it says. */
async function runChange(
  session: SSHSession,
  change: TreeChange,
  signal: AbortSignal,
  onChanged: (changed: number) => void,
): Promise<ChangeRun> {
  const run: ChangeRun = {
    changed: 0,
    failed: 0,
    finished: false,
    stoppedBy: null,
    errors: [],
  };
  const read = lines((line) => {
    if (line.kind === "done") {
      run.changed += line.count;
      onChanged(run.changed);
    } else if (line.kind === "error") {
      run.failed++;
      if (run.errors.length < MAX_ERRORS)
        run.errors.push(line.text.slice(0, 300));
    } else if (line.kind === "end") run.finished = true;
    else run.stoppedBy ??= line;
  });
  await runStreamScript(session, stoppableScript(changeTreeWork(change)), {
    signal,
    onData: (chunk) => {
      read(chunk);
      return run.finished || run.stoppedBy !== null;
    },
  });
  return run;
}

export function registerTreeRoutes(app: Express, deps: ToolDeps): void {
  const { ctx } = deps;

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
    const session = await toolSession(deps, req, res, "view");
    if (!session) return;
    const folder = req.body?.path;
    if (!isFullPath(folder) || isWindowsSftpPath(folder)) {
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
    const session = await toolSession(deps, req, res, "edit");
    if (!session) return;
    const change = readChange(req, res);
    if (!change) return;

    // Checked before the job starts: asking for a name is not a failed job.
    const checked = await firstLine(
      session,
      res,
      treeGuardWork(change.path, change.confirmName ?? ""),
    );
    if (checked === undefined || (checked && refusal(res, checked))) return;

    const total = Number(req.body.total) > 0 ? Number(req.body.total) : null;
    const controller = new AbortController();
    const job = jobs.start({
      ownerId: ctx.currentActor()!,
      featureId: "file-manager",
      kind: "file-permissions",
      hostIds: hostIdsOf(session),
      title: {
        key: "jobs.title.permissions",
        params: { name: path.posix.basename(change.path) || "/" },
      },
      stop: () => controller.abort(),
    });
    ctx.log.info(
      `Changing permissions or owner of ${change.path} (recursive=${change.recursive})`,
    );
    session.activeOperations++;
    let run: ChangeRun;
    try {
      run = await runChange(session, change, controller.signal, (changed) =>
        job.update({
          progress: total ? { done: changed, total, unit: "items" } : null,
          percent: total ? (100 * changed) / total : null,
        }),
      );
    } catch (error) {
      job.fail({ key: "jobs.detail.changeFailed" });
      if (!(error instanceof NoShellError)) throw error;
      return sendNoShell(res);
    } finally {
      session.activeOperations--;
    }

    const { changed, failed, errors, finished, stoppedBy } = run;
    const cancelled = controller.signal.aborted;
    if (cancelled) job.stopped();
    else if (stoppedBy || failed > 0 || !finished)
      job.fail({ key: "jobs.detail.changeFailed" });
    else job.done();
    if (stoppedBy && refusal(res, stoppedBy)) return;
    res.json({ changed, failed, errors, cancelled });
  });
}
