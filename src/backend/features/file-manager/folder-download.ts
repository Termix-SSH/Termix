import type { Express, Request, Response } from "express";
import { pipeCommandDownload } from "./command-download.js";
import { trackDownload } from "./download-job.js";
import { speedLimits } from "./speed-limit.js";
import { contentDisposition } from "./download-routes.js";
import { execChannel, type SSHSession } from "./session.js";
import { shellQuote } from "../../../types/shell-quote.js";
import { trimEnd } from "./trim.js";
import type { FeatureContext } from "../types.js";

type FolderArchiveFormat = "zip" | "tar.gz";

interface FolderDownloadDeps {
  ctx: FeatureContext;
  sshSessions: Record<string, SSHSession>;
  verifySessionOwnership: (session: SSHSession, userId: string) => boolean;
}

function splitPath(folderPath: string): { parent: string; name: string } {
  const trimmed = trimEnd(folderPath) || "/";
  const cut = trimmed.lastIndexOf("/");
  return {
    parent: trimmed.slice(0, cut) || "/",
    name: trimmed.slice(cut + 1),
  };
}

/** What the browser saves the folder as. */
export function folderArchiveName(
  folderPath: string,
  format: FolderArchiveFormat,
): string {
  return `${splitPath(folderPath).name || "folder"}.${format}`;
}

/**
 * Prints one word: the archiver to use (zip, then tar), or why there is none.
 * Nothing is written on the server; the archive goes to stdout.
 */
export function folderProbeCommand(folderPath: string): string {
  const dir = shellQuote(folderPath);
  return [
    `if [ ! -d ${dir} ]; then echo missing`,
    `elif [ ! -r ${dir} ] || [ ! -x ${dir} ]; then echo denied`,
    `elif command -v zip >/dev/null 2>&1; then echo zip`,
    `elif command -v tar >/dev/null 2>&1; then echo tar.gz`,
    `else echo none; fi`,
  ].join("; ");
}

export function folderArchiveCommand(
  folderPath: string,
  format: FolderArchiveFormat,
): string {
  const { parent, name } = splitPath(folderPath);
  if (format === "zip") {
    return `cd ${shellQuote(parent)} && zip -qr - -- ${shellQuote(`./${name}`)}`;
  }
  return `tar -czf - -C ${shellQuote(parent)} -- ${shellQuote(name)}`;
}

function runProbe(session: SSHSession, command: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execChannel(session, command, (err, stream) => {
      if (err) return reject(err);
      let out = "";
      stream.on("data", (chunk: Buffer) => {
        if (out.length < 256) out += chunk.toString("utf8");
      });
      stream.stderr?.on("data", () => {});
      stream.on("close", () => resolve(out.trim().split(/\s+/).pop() ?? ""));
      stream.on("error", reject);
    });
  });
}

const isFormat = (value: unknown): value is FolderArchiveFormat =>
  value === "zip" || value === "tar.gz";

export function registerFolderDownloadRoutes(
  app: Express,
  { ctx, sshSessions, verifySessionOwnership }: FolderDownloadDeps,
): void {
  const sessionFor = (
    sessionId: unknown,
    res: Response,
  ): SSHSession | undefined => {
    const session =
      typeof sessionId === "string" ? sshSessions[sessionId] : undefined;
    if (!session?.isConnected) {
      res.status(400).json({ error: "SSH session not found or not connected" });
      return undefined;
    }
    if (!verifySessionOwnership(session, ctx.currentActor()!)) {
      res.status(403).json({ error: "Session access denied" });
      return undefined;
    }
    session.lastActive = Date.now();
    return session;
  };

  /**
   * @openapi
   * /plugin-api/file-manager/downloadFolderCheck:
   *   post:
   *     summary: Check a folder can be downloaded
   *     description: Checks the folder can be read and picks the archive format the host can make (zip, else tar.gz), before the browser starts the download.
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
   *         description: The format and the file name the archive gets.
   *       400:
   *         description: Missing parameters, no session, or neither zip nor tar on the host (code noArchiver).
   *       403:
   *         description: The folder can't be read.
   *       404:
   *         description: The folder does not exist.
   *       500:
   *         description: The check could not run.
   */
  app.post("/downloadFolderCheck", async (req, res) => {
    const { sessionId, path: folderPath } = req.body ?? {};
    if (typeof folderPath !== "string" || !folderPath.startsWith("/")) {
      return res.status(400).json({ error: "Missing download parameters" });
    }
    const session = sessionFor(sessionId, res);
    if (!session) return;
    try {
      const answer = await runProbe(session, folderProbeCommand(folderPath));
      if (answer === "missing") {
        return res
          .status(404)
          .json({ error: "Folder not found", fileNotFound: true });
      }
      if (answer === "denied") {
        return res.status(403).json({ error: "Permission denied" });
      }
      if (!isFormat(answer)) {
        return res.status(400).json({
          error:
            "Downloading a folder needs zip or tar on the host. Install one of them, then try again.",
          code: "noArchiver",
        });
      }
      res.json({
        format: answer,
        fileName: folderArchiveName(folderPath, answer),
      });
    } catch (err) {
      ctx.log.warn(`Folder download check failed: ${(err as Error).message}`);
      res.status(500).json({ error: "Folder download check failed" });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/downloadFolderStream:
   *   post:
   *     summary: Download a folder as an archive
   *     description: Streams the folder as a zip or tar.gz made on the fly. Nothing is written on the host.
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
   *               format:
   *                 type: string
   *                 enum: [zip, tar.gz]
   *     responses:
   *       200:
   *         description: The archive stream.
   *       400:
   *         description: Missing parameters or no session.
   *       403:
   *         description: Permission denied.
   *       500:
   *         description: Download failed.
   *   get:
   *     summary: Download a folder as an archive from a link
   *     description: The same download with sessionId, path and format in the query, so the browser can save it straight from the server.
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
   *       - in: query
   *         name: format
   *         required: true
   *         schema:
   *           type: string
   *           enum: [zip, tar.gz]
   *     responses:
   *       200:
   *         description: The archive stream.
   *       400:
   *         description: Missing parameters or no session.
   *       500:
   *         description: Download failed.
   */
  const streamFolder = (req: Request, res: Response) => {
    const params = (req.method === "GET" ? req.query : req.body) ?? {};
    const folderPath = params.path;
    const format = params.format;
    if (
      typeof folderPath !== "string" ||
      !folderPath.startsWith("/") ||
      !isFormat(format)
    ) {
      return res.status(400).json({ error: "Missing download parameters" });
    }
    const session = sessionFor(params.sessionId, res);
    if (!session) return;
    res.setHeader(
      "Content-Type",
      format === "zip" ? "application/zip" : "application/gzip",
    );
    res.setHeader(
      "Content-Disposition",
      contentDisposition(folderArchiveName(folderPath, format)),
    );
    const userId = ctx.currentActor()!;
    const transfer = trackDownload(req, res, {
      userId,
      name: folderArchiveName(folderPath, format),
      hostId: session.hostId,
    });
    execChannel(
      session,
      folderArchiveCommand(folderPath, format),
      (err, stream) => {
        if (err) {
          ctx.log.warn(`Folder download failed to start: ${err.message}`);
          if (!res.headersSent)
            res.status(500).json({ error: "Download failed" });
          return;
        }
        pipeCommandDownload(stream, res, {
          flow: speedLimits.flow(userId, transfer),
        });
      },
    );
  };

  app.post("/downloadFolderStream", streamFolder);
  app.get("/downloadFolderStream", streamFolder);
}
