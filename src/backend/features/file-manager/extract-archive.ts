import { jobs as coreJobs } from "../../jobs/jobs.js";
import { basename } from "node:path/posix";
import { randomUUID } from "node:crypto";
import type { Express } from "express";
import { execCollected } from "./exec-collected.js";
import { execChannel } from "./session.js";
import { escapeSingleQuoted, shellQuote } from "../../../types/shell-quote.js";
import { joinPath, openSession, type SessionDeps } from "./open-session.js";

const isTar = (name: string) =>
  /\.(tar|tar\.gz|tgz|tar\.bz2|tbz2|tar\.xz|txz)$/.test(name);

type ExtractCommand = {
  command: string;
  targetPath: string;
  /** Whether the command prints one line per extracted entry on stdout. */
  listsEntries: boolean;
  /** Prints the number of entries in the archive, when that is cheap to get. */
  countCommand?: string;
};

/** Unpacks a single file, but never over one that is there. */
function unpackOneFile(program: string, archive: string, output: string) {
  const script = [
    `if [ -e "$2" ] || [ -L "$2" ]; then echo "$2 already exists" >&2; exit 1; fi`,
    `set -C`,
    `: > "$2" || exit 1`,
    `${program} -c < "$1" >| "$2" || { c=$?; rm -f "$2"; exit $c; }`,
  ].join("; ");
  return `sh -c ${shellQuote(script)} sh ${shellQuote(archive)} ${shellQuote(output)}`;
}

/**
 * The command that extracts an archive on the remote host, picked by file
 * extension. With `verbose`, tar and unzip print each entry as it is written
 * so the caller can count them.
 */
export function buildExtractCommand(
  archivePath: string,
  extractPath?: string,
  { verbose = false }: { verbose?: boolean } = {},
): ExtractCommand | null {
  const fileExt = (archivePath.split("/").pop() || "").toLowerCase();
  const targetPath =
    extractPath || archivePath.substring(0, archivePath.lastIndexOf("/"));
  const archive = escapeSingleQuoted(archivePath);
  const target = escapeSingleQuoted(targetPath);
  const v = verbose ? "v" : "";
  const result = (command: string, extra: Partial<ExtractCommand> = {}) => ({
    command,
    targetPath,
    listsEntries: false,
    ...extra,
  });
  const tar = (flags: string) =>
    result(`tar -x${v}${flags} '${archive}' -C '${target}'`, {
      listsEntries: verbose,
    });

  if (fileExt.endsWith(".tar.gz") || fileExt.endsWith(".tgz")) return tar("zf");
  if (fileExt.endsWith(".tar.bz2") || fileExt.endsWith(".tbz2"))
    return tar("jf");
  if (fileExt.endsWith(".tar.xz") || fileExt.endsWith(".txz")) return tar("Jf");
  if (fileExt.endsWith(".tar")) return tar("f");
  if (fileExt.endsWith(".zip")) {
    // unzip already prints a line per entry; -q is what silences it.
    return result(
      `unzip ${verbose ? "" : "-q "}-o '${archive}' -d '${target}'`,
      {
        listsEntries: verbose,
        countCommand: verbose ? `unzip -Z1 '${archive}' | wc -l` : undefined,
      },
    );
  }
  const packed = /\.(gz|bz2|xz)$/.exec(fileExt)?.[1];
  if (packed) {
    const name = archivePath
      .split("/")
      .pop()!
      .slice(0, -packed.length - 1);
    return result(
      unpackOneFile(
        { gz: "gunzip", bz2: "bunzip2", xz: "unxz" }[packed]!,
        archivePath,
        joinPath(targetPath, name || "unpacked"),
      ),
    );
  }
  // Neither may stop to ask: nobody can answer.
  if (fileExt.endsWith(".7z"))
    return result(`7z x -y '-o${target}' -- '${archive}' </dev/null`);
  if (fileExt.endsWith(".rar"))
    return result(`unrar x -o+ -- '${archive}' '${target}/' </dev/null`);
  return null;
}

/** Turns a failed extract's stderr into a message that says what to install. */
export function friendlyExtractError(
  archivePath: string,
  errorOutput: string,
): string {
  const fileExt = (archivePath.split("/").pop() || "").toLowerCase();
  if (!errorOutput) return "Failed to extract archive";
  if (!errorOutput.includes("not found")) return errorOutput;

  let missingCmd = "";
  let installHint = "";
  if (fileExt.endsWith(".zip")) {
    missingCmd = "unzip";
    installHint = "apt install unzip / yum install unzip / brew install unzip";
  } else if (isTar(fileExt)) {
    missingCmd = "tar";
    installHint = "Usually pre-installed on Linux/Unix systems";
  } else if (fileExt.endsWith(".gz")) {
    missingCmd = "gunzip";
    installHint = "apt install gzip / yum install gzip / Usually pre-installed";
  } else if (fileExt.endsWith(".bz2")) {
    missingCmd = "bunzip2";
    installHint = "apt install bzip2 / yum install bzip2 / brew install bzip2";
  } else if (fileExt.endsWith(".xz")) {
    missingCmd = "unxz";
    installHint = "apt install xz-utils / yum install xz / brew install xz";
  } else if (fileExt.endsWith(".7z")) {
    missingCmd = "7z";
    installHint =
      "apt install p7zip-full / yum install p7zip / brew install p7zip";
  } else if (fileExt.endsWith(".rar")) {
    missingCmd = "unrar";
    installHint = "apt install unrar / yum install unrar / brew install unrar";
  }
  return missingCmd
    ? `Command '${missingCmd}' not found on remote server. Please install it first: ${installHint}`
    : errorOutput;
}

/** unzip prints a header and a summary; only these lines are entries. */
const UNZIP_ENTRY = /^\s*(inflating|extracting|creating|linking):/;

type ExtractJob = {
  id: string;
  userId: string;
  sessionId: string;
  archivePath: string;
  extractPath: string;
  status: "running" | "done" | "error";
  /** Entries written so far, when the command lists them. */
  extracted?: number;
  /** Entries in the archive, when it could be counted cheaply. */
  total?: number;
  error?: string;
};

type ExtractRoutesDeps = SessionDeps & {
  scheduleSessionCleanup: (sessionId: string) => void;
  /** How long a finished job stays readable. */
  keepFinishedMs?: number;
};

export function registerExtractProgressRoutes(
  app: Express,
  deps: ExtractRoutesDeps,
): void {
  const {
    ctx,
    sshSessions,
    scheduleSessionCleanup,
    keepFinishedMs = 10 * 60 * 1000,
  } = deps;
  const jobs = new Map<string, ExtractJob>();

  /**
   * @openapi
   * /plugin-api/file-manager/extractArchive/start:
   *   post:
   *     summary: Start extracting an archive
   *     description: Starts extracting an archive on the remote host and answers at once with an operation id. Poll /extractArchive/status/{operationId} for progress and the result. The same formats as /extractArchive are supported.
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
   *               archivePath:
   *                 type: string
   *               extractPath:
   *                 type: string
   *     responses:
   *       202:
   *         description: Extraction started.
   *       400:
   *         description: Missing required parameters, SSH connection not established, or unsupported archive format.
   *       403:
   *         description: Session access denied.
   */
  app.post("/extractArchive/start", (req, res) => {
    const { sessionId, archivePath, extractPath } = req.body ?? {};
    const userId = ctx.currentActor()!;

    if (
      typeof sessionId !== "string" ||
      typeof archivePath !== "string" ||
      !sessionId ||
      !archivePath ||
      (extractPath !== undefined && typeof extractPath !== "string")
    ) {
      return res.status(400).json({ error: "Missing required parameters" });
    }
    const session = openSession(
      deps,
      sessionId,
      res,
      "SSH session not connected",
    );
    if (!session) return;
    const plan = buildExtractCommand(archivePath, extractPath, {
      verbose: true,
    });
    if (!plan) {
      return res.status(400).json({ error: "Unsupported archive format" });
    }

    scheduleSessionCleanup(sessionId);

    const job: ExtractJob = {
      id: randomUUID(),
      userId,
      sessionId,
      archivePath,
      extractPath: plan.targetPath,
      status: "running",
      extracted: plan.listsEntries ? 0 : undefined,
    };
    jobs.set(job.id, job);
    const progress = coreJobs.start({
      id: job.id,
      ownerId: userId,
      kind: "file-extract",
      featureId: "file-manager",
      title: {
        key: "jobs.title.extracting",
        params: { name: basename(archivePath) },
      },
      hostIds: session.hostId ? [session.hostId] : [],
    });

    // The session stays open while the archive extracts, however long it takes.
    session.activeOperations++;
    const finish = (error?: string) => {
      if (job.status !== "running") return;
      job.status = error === undefined ? "done" : "error";
      job.error = error;
      if (error === undefined) progress.done();
      else
        progress.fail({
          key: "features.file-manager.fileManager.extractFailed",
        });
      if (error !== undefined) {
        ctx.log.error(`Extract failed: ${archivePath} ${error}`);
      }
      session.activeOperations--;
      setTimeout(() => jobs.delete(job.id), keepFinishedMs).unref?.();
    };

    if (plan.countCommand) {
      execCollected(session, plan.countCommand, (err, stream) => {
        if (err) return;
        let out = "";
        stream.on("data", (data: Buffer) => {
          if (out.length < 64) out += data.toString();
        });
        stream.stderr.on("data", () => {});
        stream.on("error", () => {});
        stream.on("close", (code: number) => {
          const total = Number.parseInt(out.trim(), 10);
          if (code === 0 && Number.isFinite(total) && total > 0)
            job.total = total;
        });
      });
    }

    const isZip = archivePath.toLowerCase().endsWith(".zip");
    // Not kept in memory, so a long list of names must not end it.
    execChannel(session, plan.command, (err, stream) => {
      if (err) {
        finish("Failed to execute extract command");
        return;
      }
      let errorOutput = "";
      let partial = "";
      stream.on("data", (data: Buffer) => {
        if (!plan.listsEntries) return;
        const lines = (partial + data.toString()).split("\n");
        partial = lines.pop() ?? "";
        for (const line of lines) {
          if (!line || (isZip && !UNZIP_ENTRY.test(line))) continue;
          job.extracted = (job.extracted ?? 0) + 1;
        }
        if (job.total)
          progress.update({
            progress: {
              done: job.extracted ?? 0,
              total: job.total,
              unit: "items",
            },
            percent: (100 * (job.extracted ?? 0)) / job.total,
          });
      });
      stream.stderr.on("data", (data: Buffer) => {
        if (errorOutput.length < 8192) errorOutput += data.toString();
      });
      stream.on("error", () => finish("Stream error while extracting archive"));
      stream.on("close", (code: number) => {
        if (code === 0) finish();
        else finish(friendlyExtractError(archivePath, errorOutput.trim()));
      });
    });

    res.status(202).json({ operationId: job.id, extractPath: job.extractPath });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/extractArchive/status/{operationId}:
   *   get:
   *     summary: Progress of an archive extraction
   *     description: Reports whether an extraction started with /extractArchive/start is running, done or failed, with the number of entries written so far and the total when they are known.
   *     tags:
   *       - File Manager
   *     parameters:
   *       - in: path
   *         name: operationId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The extraction's status.
   *       404:
   *         description: No such extraction for this user.
   */
  app.get("/extractArchive/status/:operationId", (req, res) => {
    const job = jobs.get(String(req.params.operationId));
    // Someone else's job answers the same as a missing one.
    if (!job || job.userId !== ctx.currentActor()) {
      return res.status(404).json({ error: "Extraction not found" });
    }
    const session = sshSessions[job.sessionId];
    if (session && job.status === "running") session.lastActive = Date.now();
    res.json({
      status: job.status,
      extracted: job.extracted,
      total: job.total,
      error: job.error,
      extractPath: job.extractPath,
    });
  });
}
