import path from "node:path";
import type { Express } from "express";
import type { Stats } from "ssh2";
import { jobs } from "../../jobs/jobs.js";
import { isWindowsSftpPath } from "../shared/sftp-paths.js";
import {
  checksumOverSftp,
  checksumWork,
  isAlgorithm,
  parseChecksum,
  type Algorithm,
} from "./checksum.js";
import { NoShellError, runStreamScript } from "./run-script.js";
import { stoppableScript } from "./search-scripts.js";
import { getSessionSftp, type SSHSession } from "./session.js";
import {
  abortWithRequest,
  call,
  hostIdsOf,
  toolSession,
  type ToolDeps,
} from "./tool-session.js";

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

export function registerChecksumRoute(app: Express, deps: ToolDeps): void {
  const { ctx } = deps;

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
    const session = await toolSession(deps, req, res);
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
      hostIds: hostIdsOf(session),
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
