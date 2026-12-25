import type { FileEntry, SFTPWrapper, Stats } from "ssh2";
import type { Express } from "express";
import {
  isSudoPasswordRejected,
  stripSudoPrompts,
  sudoStdin,
  sudoStdinCommand,
} from "../shared/sudo.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { shellQuote } from "../../../types/shell-quote.js";
import type { FeatureContext } from "../types.js";
import { runCommand, type CommandResult } from "./exec-collected.js";
import { resolveHomeDirectory } from "./home-directory.js";
import { parseLsListing, type ListedFile } from "./ls-listing.js";
import { joinPath, openSession, type SessionDeps } from "./open-session.js";
import { isPathCheckMarker } from "./path-check-marker.js";
import { readDirectory } from "./read-directory.js";
import { getLiveSessionSftp, type SSHSession } from "./session.js";
import { formatMtime, isExecutableFile, modeToPermissions } from "./utils.js";

const LISTING_TIMEOUT_MS = 120_000;
const LINKS_TIMEOUT_MS = 5000;

type ListingResult = { status: number; body: unknown };

interface ListingRequest {
  path: string;
  /** A guess at what is opened next: never worth asking sudo for. */
  prefetch: boolean;
  sudoPassword: string | undefined;
}

const isDenied = (message: string) =>
  /permission denied|access denied/i.test(message);

/** The listing, or a 504 when the host never answers: others wait on it too. */
async function withWatchdog(
  session: SSHSession,
  run: () => Promise<ListingResult>,
): Promise<ListingResult> {
  session.activeOperations++;
  let watchdog: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<ListingResult>((resolve) => {
        watchdog = setTimeout(
          () => resolve({ status: 504, body: {} }),
          LISTING_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(watchdog);
    session.activeOperations--;
  }
}

function fileFromEntry(entry: FileEntry, folder: string): ListedFile {
  const attrs = entry.attrs as Stats;
  const permissions = modeToPermissions(attrs.mode);
  const isDirectory = attrs.isDirectory();
  const isLink = attrs.isSymbolicLink();
  return {
    name: entry.filename,
    type: isDirectory ? "directory" : isLink ? "link" : "file",
    size: isDirectory ? undefined : attrs.size,
    modified: formatMtime(attrs.mtime),
    modifiedTimestamp: attrs.mtime,
    permissions,
    owner: String(attrs.uid),
    group: String(attrs.gid),
    linkTarget: undefined,
    path: joinPath(folder, entry.filename),
    executable:
      !isDirectory && !isLink && isExecutableFile(permissions, entry.filename),
  };
}

/** Fills in where a link leads, so a link to a folder shows and opens as one. */
function resolveLink(sftp: SFTPWrapper, file: ListedFile): Promise<unknown> {
  return Promise.all([
    new Promise<void>((resolve) =>
      sftp.readlink(file.path, (error, target) => {
        if (!error && target) file.linkTarget = target;
        resolve();
      }),
    ),
    new Promise<void>((resolve) =>
      sftp.stat(file.path, (error, stats) => {
        // 2 is "no such file": the link leads nowhere.
        if ((error as { code?: number } | undefined)?.code === 2) {
          file.linkBroken = true;
        } else if (!error && stats) {
          const isDirectory = stats.isDirectory();
          file.linkTargetType = isDirectory ? "directory" : "file";
          file.size = isDirectory ? undefined : stats.size;
        }
        resolve();
      }),
    ),
  ]);
}

export function registerFileListingRoutes(
  app: Express,
  deps: SessionDeps,
): void {
  const { ctx } = deps;
  const listFolder = createFolderLister(ctx);
  const pending = new WeakMap<
    SSHSession,
    Map<
      string,
      {
        sudoPassword: string | undefined;
        promise: Promise<ListingResult>;
      }
    >
  >();

  /**
   * @openapi
   * /plugin-api/file-manager/listFiles:
   *   get:
   *     summary: List files in a directory
   *     description: Lists the files and directories in a given path on the remote host.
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
   *         description: A list of files and directories.
   *       400:
   *         description: Session ID is required or SSH connection not established.
   *       404:
   *         description: The folder does not exist.
   *       500:
   *         description: Failed to list files.
   */
  app.get("/listFiles", async (req, res) => {
    const sessionId = req.query.sessionId as string;
    const send = ({ status, body }: ListingResult) => {
      if (res.destroyed || res.writableEnded || res.headersSent) return;
      return res.status(status).json(body);
    };
    const session = openSession(deps, sessionId, res);
    if (!session) return;

    let path = (req.query.path as string) || ".";
    if (path === ".") {
      try {
        path = await resolveHomeDirectory(session);
      } catch (error) {
        ctx.log.warn(
          `Could not resolve home directory: ${getErrorMessage(error)}`,
        );
        return send({ status: 500, body: {} });
      }
      // Home discovery yields; the session or its ownership may have changed.
      if (openSession(deps, sessionId, res) !== session) {
        return send({
          status: 400,
          body: { error: "SSH connection not established" },
        });
      }
    }

    const sudoPassword = session.sudoPassword;
    const { epoch: asked } = req.query;
    const epoch =
      typeof asked === "string" && /^\d+$/.test(asked) ? asked : "0";
    const prefetch = req.query.prefetch === "true";
    const force = req.query.force === "true";
    const key = JSON.stringify([ctx.currentActor(), path, epoch, prefetch]);
    let listings = pending.get(session);
    if (!listings) pending.set(session, (listings = new Map()));
    const inFlight = listings.get(key);
    if (!force && inFlight && inFlight.sudoPassword === sudoPassword) {
      return send(await inFlight.promise);
    }

    ctx.log.info(`Opening SFTP channel for listFiles: ${sessionId}`);
    const promise = withWatchdog(session, () =>
      listFolder(session, { path, prefetch, sudoPassword }),
    );
    if (!force) {
      const entry = { sudoPassword, promise };
      listings.set(key, entry);
      void promise.then(() => {
        if (listings.get(key) === entry) listings.delete(key);
      });
    }
    send(await promise);
  });
}

function createFolderLister(ctx: FeatureContext) {
  /** Over SFTP. Null when the shell should try instead. */
  async function listOverSftp(
    session: SSHSession,
    { path, prefetch }: ListingRequest,
  ): Promise<ListingResult | null> {
    const sftp = await getLiveSessionSftp(session);
    let entries: FileEntry[];
    try {
      entries = await new Promise((resolve, reject) =>
        readDirectory(
          sftp,
          path,
          (error, list) => (error ? reject(error) : resolve(list)),
          (error) =>
            ctx.log.warn(`SFTP directory close failed: ${error.message}`),
        ),
      );
    } catch (error) {
      const { code, message } = error as Error & { code?: number };
      if (prefetch && (code === 3 || isDenied(message)))
        return skippedSudo(path);
      ctx.log.warn(`SFTP readdir failed, trying the shell: ${message}`);
      return null;
    }

    const files = entries
      .filter(({ filename }) => !isPathCheckMarker(filename))
      .map((entry) => fileFromEntry(entry, path));
    const links = files.filter((file) => file.type === "link");
    if (links.length) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        Promise.all(links.map((link) => resolveLink(sftp, link))),
        new Promise((resolve) => {
          timer = setTimeout(resolve, LINKS_TIMEOUT_MS);
        }),
      ]);
      clearTimeout(timer);
    }
    return { status: 200, body: { files, path } };
  }

  const skippedSudo = (path: string): ListingResult => ({
    status: 403,
    body: { needsSudo: true, prefetchSkippedSudo: true, path },
  });
  // The host answered, so this is not a lost connection.
  const listFailed = (status: number, error: string): ListingResult => {
    ctx.log.warn(error);
    return { status, body: { error, listFailed: true } };
  };
  const listed = (
    { stdout, stderr }: CommandResult,
    path: string,
  ): ListingResult => {
    const files = parseLsListing(stdout, path);
    if (files) return { status: 200, body: { files, path } };
    const detail = (stderr || stdout).trim().split("\n")[0].slice(0, 200);
    return listFailed(
      422,
      `Could not read this folder: ${detail || "no output"}`,
    );
  };

  async function listOverShell(
    session: SSHSession,
    request: ListingRequest,
  ): Promise<ListingResult> {
    const { path, prefetch, sudoPassword } = request;
    const folder = shellQuote(path);
    const result = await runCommand(
      session,
      // BusyBox ls (routers) may not know --color, so try without it.
      `ls -la --color=never ${folder} 2>/dev/null || ls -la ${folder}`,
    );
    if (result.code === 0) return listed(result, path);
    const { code, stderr } = result;
    if (!isDenied(stderr)) {
      const detail = stderr.trim().slice(0, 300) || `exit ${code}`;
      return listFailed(
        /no such file/i.test(stderr) ? 404 : 422,
        `Could not read this folder: ${detail}`,
      );
    }
    if (prefetch) return skippedSudo(path);
    if (sudoPassword) return listWithSudo(session, path, sudoPassword);
    return {
      status: 403,
      body: {
        error: `Permission denied: Cannot access ${path}`,
        needsSudo: true,
        path,
      },
    };
  }

  async function listWithSudo(
    session: SSHSession,
    path: string,
    sudoPassword: string,
  ): Promise<ListingResult> {
    const result = await runCommand(
      session,
      sudoStdinCommand(`/bin/ls -la --color=never ${shellQuote(path)}`),
      // stdin, not argv: keeps the password out of the process list
      { stdin: Buffer.from(sudoStdin(sudoPassword)) },
    );
    const stdout = stripSudoPrompts(result.stdout);
    if (isSudoPasswordRejected(stdout, result.stderr)) {
      if (session.sudoPassword === sudoPassword)
        session.sudoPassword = undefined;
      return {
        status: 403,
        body: {
          error: "Sudo authentication failed. Please try again.",
          needsSudo: true,
          sudoFailed: true,
          path,
        },
      };
    }
    return listed({ ...result, stdout }, path);
  }

  return async function listFolder(
    session: SSHSession,
    request: ListingRequest,
  ): Promise<ListingResult> {
    let channelFailed = false;
    // SCP legacy mode is for hosts without an SFTP server: list with ls.
    if (!session.scpLegacy) {
      try {
        const result = await listOverSftp(session, request);
        if (result) return result;
      } catch (error) {
        const message = getErrorMessage(error);
        ctx.log.warn(`SFTP failed for listFiles, trying the shell: ${message}`);
        channelFailed = /channel open failure|open failed/i.test(message);
        // The shell may still work (a host with no SFTP server), so only a
        // failed shell marks the session gone.
        if (channelFailed) session.sftp = undefined;
      }
    }
    if (!session.isConnected) return { status: 503, body: {} };
    try {
      return await listOverShell(session, request);
    } catch (error) {
      if (channelFailed) session.isConnected = false;
      ctx.log.error("SSH listFiles error:", error as Error);
      return { status: 500, body: {} };
    }
  };
}
