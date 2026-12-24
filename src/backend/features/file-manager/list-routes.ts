import type { Stats } from "ssh2";
import {
  isSudoPasswordRejected,
  stripSudoPrompts,
  sudoStdin,
  sudoStdinCommand,
} from "../shared/sudo.js";
import { resolveHomeDirectory } from "./home-directory.js";
import { readDirectory } from "./read-directory.js";
import { getErrorMessage } from "../../utils/error-message.js";
import type { Express } from "express";
import { getLiveSessionSftp, type SSHSession } from "./session.js";
import { execCollected } from "./exec-collected.js";
import { isPathCheckMarker } from "./path-check-marker.js";
import {
  formatMtime,
  isExecutableFile,
  modeToPermissions,
  parseLsDateToTimestamp,
} from "./utils.js";
import { escapeSingleQuoted } from "../../../types/shell-quote.js";
import type { FeatureContext } from "../types.js";

type FileListingRoutesDeps = {
  ctx: FeatureContext;
  sshSessions: Record<string, SSHSession>;
  verifySessionOwnership: (session: SSHSession, userId: string) => boolean;
};

type ListingResult = { status: number; body: unknown };

export function registerFileListingRoutes(
  app: Express,
  { ctx, sshSessions, verifySessionOwnership }: FileListingRoutesDeps,
): void {
  const pendingListings = new WeakMap<
    SSHSession,
    Map<
      string,
      {
        sudoPassword: SSHSession["sudoPassword"];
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
   *       500:
   *         description: Failed to list files.
   */
  app.get("/listFiles", async (req, res) => {
    const sessionId = req.query.sessionId as string;
    const sshConn = sshSessions[sessionId];
    let sshPath = (req.query.path as string) || ".";
    const userId = ctx.currentActor()!;
    let closed = false;
    res.on("close", () => {
      closed = true;
    });
    const sendJson = ({ status, body }: ListingResult) => {
      if (closed || res.destroyed || res.writableEnded || res.headersSent)
        return;
      return res.status(status).json(status >= 500 ? {} : body);
    };

    if (!sessionId) {
      return sendJson({
        status: 400,
        body: { error: "Session ID is required" },
      });
    }

    if (!sshConn?.isConnected) {
      return sendJson({
        status: 400,
        body: { error: "SSH connection not established" },
      });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return sendJson({
        status: 403,
        body: { error: "Session access denied" },
      });
    }

    if (sshPath === ".") {
      try {
        sshPath = await resolveHomeDirectory(sshConn);
      } catch (error) {
        return sendJson({
          status: 500,
          body: {
            error: getErrorMessage(error, "Could not resolve home directory"),
          },
        });
      }
      // Home discovery yields; the session or its ownership may have changed.
      if (sshSessions[sessionId] !== sshConn || !sshConn.isConnected) {
        return sendJson({
          status: 400,
          body: { error: "SSH connection not established" },
        });
      }
      if (!verifySessionOwnership(sshConn, userId)) {
        return sendJson({
          status: 403,
          body: { error: "Session access denied" },
        });
      }
    }

    const sudoPassword = sshConn.sudoPassword;
    const force = req.query.force === "true";
    const epoch =
      typeof req.query.epoch === "string" && /^\d+$/.test(req.query.epoch)
        ? req.query.epoch
        : "0";
    const prefetch = req.query.prefetch === "true";
    const listKey = JSON.stringify([userId, sshPath, epoch, prefetch]);
    let listings = pendingListings.get(sshConn);
    if (!listings) {
      listings = new Map();
      pendingListings.set(sshConn, listings);
    }
    const inFlight = listings.get(listKey);
    if (!force && inFlight && inFlight.sudoPassword === sudoPassword) {
      return sendJson(await inFlight.promise);
    }
    let settle!: (result: ListingResult) => void;
    const promise = new Promise<ListingResult>((resolve) => {
      settle = resolve;
    });
    if (!force) listings.set(listKey, { sudoPassword, promise });
    let settled = false;
    let released = false;
    // Once-only so the watchdog and a late callback never double-decrement.
    const release = () => {
      if (released) return;
      released = true;
      sshConn.activeOperations--;
    };
    // Joiners wait on this promise; a hung SFTP/exec callback must not strand them.
    const watchdog = setTimeout(() => {
      release();
      finish(504, { error: "Directory listing timed out" });
    }, 30_000);
    const finish = (status: number, body: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog);
      if (!force && listings.get(listKey)?.promise === promise) {
        listings.delete(listKey);
      }
      settle({ status, body });
    };

    sshConn.lastActive = Date.now();
    sshConn.activeOperations++;
    const trySFTP = () => {
      try {
        ctx.log.info(`Opening SFTP channel for listFiles: ${sessionId}`);
        getLiveSessionSftp(sshConn)
          .then((sftp) => {
            readDirectory(
              sftp,
              sshPath,
              (readdirErr, list) => {
                if (readdirErr) {
                  if (
                    prefetch &&
                    ((readdirErr as Error & { code?: number }).code === 3 ||
                      /permission denied|access denied/i.test(
                        readdirErr.message,
                      ))
                  ) {
                    release();
                    return finish(403, {
                      needsSudo: true,
                      prefetchSkippedSudo: true,
                      path: sshPath,
                    });
                  }
                  ctx.log.warn(
                    `SFTP readdir failed, trying fallback: ${readdirErr.message}`,
                  );
                  tryFallbackMethod();
                  return;
                }

                const symlinks: Array<{ index: number; path: string }> = [];
                const files: Array<{
                  name: string;
                  type: string;
                  size: number | undefined;
                  modified: string;
                  modifiedTimestamp: number;
                  permissions: string;
                  owner: string;
                  group: string;
                  linkTarget: string | undefined;
                  linkTargetType?: "file" | "directory";
                  linkBroken?: boolean;
                  path: string;
                  executable: boolean;
                }> = [];

                for (const entry of list) {
                  if (
                    entry.filename === "." ||
                    entry.filename === ".." ||
                    isPathCheckMarker(entry.filename)
                  )
                    continue;

                  const attrs = entry.attrs;
                  const permissions = modeToPermissions(attrs.mode);
                  const isDirectory = (attrs as Stats).isDirectory();
                  const isLink = (attrs as Stats).isSymbolicLink();

                  const fileEntry = {
                    name: entry.filename,
                    type: isDirectory ? "directory" : isLink ? "link" : "file",
                    size: isDirectory ? undefined : attrs.size,
                    modified: formatMtime(attrs.mtime),
                    modifiedTimestamp: attrs.mtime,
                    permissions,
                    owner: String(attrs.uid),
                    group: String(attrs.gid),
                    linkTarget: undefined as string | undefined,
                    path: `${sshPath.endsWith("/") ? sshPath : sshPath + "/"}${entry.filename}`,
                    executable:
                      !isDirectory && !isLink
                        ? isExecutableFile(permissions, entry.filename)
                        : false,
                  };

                  if (isLink) {
                    symlinks.push({
                      index: files.length,
                      path: fileEntry.path,
                    });
                  }

                  files.push(fileEntry);
                }

                if (symlinks.length === 0) {
                  release();
                  return finish(200, { files, path: sshPath });
                }

                let resolved = 0;
                let responded = false;

                const sendResponse = () => {
                  if (responded) return;
                  responded = true;
                  release();
                  finish(200, { files, path: sshPath });
                };

                const readlinkTimeout = setTimeout(sendResponse, 5000);
                // Each link needs its readlink and a stat of what it points
                // at, so a link to a folder shows and opens as one.
                const pending = symlinks.length * 2;
                const settleOne = () => {
                  resolved++;
                  if (resolved === pending) {
                    clearTimeout(readlinkTimeout);
                    sendResponse();
                  }
                };

                for (const link of symlinks) {
                  sftp.readlink(link.path, (linkErr, target) => {
                    if (!linkErr && target) {
                      files[link.index].linkTarget = target;
                    }
                    settleOne();
                  });
                  sftp.stat(link.path, (statErr, stats) => {
                    // 2 is "no such file": the link leads nowhere.
                    if (
                      (statErr as { code?: number } | undefined)?.code === 2
                    ) {
                      files[link.index].linkBroken = true;
                    } else if (!statErr && stats) {
                      const file = files[link.index];
                      if (stats.isDirectory()) {
                        file.linkTargetType = "directory";
                        file.size = undefined;
                      } else {
                        file.linkTargetType = "file";
                        file.size = stats.size;
                      }
                    }
                    settleOne();
                  });
                }
              },
              (error) =>
                ctx.log.warn(`SFTP directory close failed: ${error.message}`),
            );
          })
          .catch((err: Error) => {
            ctx.log.warn(
              `SFTP failed for listFiles, trying fallback: ${err.message}`,
            );
            const isChannelFailure =
              err.message.toLowerCase().includes("channel open failure") ||
              err.message.toLowerCase().includes("open failed");
            // The exec fallback may still work (a host with no SFTP server), so
            // only a failed fallback marks the session gone.
            if (isChannelFailure) sshConn.sftp = undefined;
            tryFallbackMethod(isChannelFailure);
          });
      } catch (sftpErr: unknown) {
        const errMsg = getErrorMessage(sftpErr);
        ctx.log.warn(`SFTP connection error, trying fallback: ${errMsg}`);
        tryFallbackMethod();
      }
    };

    const tryFallbackMethod = (channelFailed = false) => {
      if (!sshConn?.isConnected) {
        release();
        return finish(503, {
          error: "SSH session disconnected",
          disconnected: true,
        });
      }
      try {
        const escapedPath = escapeSingleQuoted(sshPath);
        execCollected(
          sshConn,
          // BusyBox ls (routers) may not know --color, so try without it.
          `ls -la --color=never '${escapedPath}' 2>/dev/null || ls -la '${escapedPath}'`,
          (err, stream) => {
            if (err) {
              if (channelFailed) sshConn.isConnected = false;
              release();
              ctx.log.error("SSH listFiles error:", err);
              return finish(500, { error: err.message });
            }

            let data = "";
            let errorData = "";

            stream.on("data", (chunk: Buffer) => {
              data += chunk.toString();
            });

            stream.stderr.on("data", (chunk: Buffer) => {
              errorData += chunk.toString();
            });

            stream.on("close", (code) => {
              if (code !== 0) {
                const isPermissionDenied =
                  errorData.toLowerCase().includes("permission denied") ||
                  errorData.toLowerCase().includes("access denied");

                if (isPermissionDenied) {
                  if (prefetch) {
                    release();
                    return finish(403, {
                      needsSudo: true,
                      prefetchSkippedSudo: true,
                      path: sshPath,
                    });
                  }
                  if (sudoPassword) {
                    ctx.log.info(
                      "Permission denied for listFiles, retrying with sudo",
                    );
                    tryWithSudo();
                    return;
                  }

                  release();
                  ctx.log.warn(
                    `Permission denied for listFiles, sudo required: ${sshPath}`,
                  );
                  return finish(403, {
                    error: `Permission denied: Cannot access ${sshPath}`,
                    needsSudo: true,
                    path: sshPath,
                  });
                }

                release();
                ctx.log.error(
                  `SSH listFiles command failed with code ${code}: ${errorData.replace(/\n/g, " ").trim()}`,
                );
                // The host answered, so this is not a lost connection.
                const detail = errorData.trim().slice(0, 300) || `exit ${code}`;
                return finish(/no such file/i.test(errorData) ? 404 : 422, {
                  error: `Could not read this folder: ${detail}`,
                  listFailed: true,
                });
              }
              release();

              const lines = data.split("\n").filter((line) => line.trim());
              const files = [];
              let sawSelf = false;

              for (let i = 1; i < lines.length; i++) {
                const line = lines[i];
                const parts = line.split(/\s+/);
                if (parts.length >= 9) {
                  const permissions = parts[0];
                  const owner = parts[2];
                  const group = parts[3];
                  const size = parseInt(parts[4], 10);

                  let dateStr = "";
                  const nameStartIndex = 8;

                  if (parts[5] && parts[6] && parts[7]) {
                    dateStr = `${parts[5]} ${parts[6]} ${parts[7]}`;
                  }

                  const name = parts.slice(nameStartIndex).join(" ");
                  const isDirectory = permissions.startsWith("d");
                  const isLink = permissions.startsWith("l");

                  if (name === ".") sawSelf = true;
                  if (name === "." || name === ".." || isPathCheckMarker(name))
                    continue;

                  let actualName = name;
                  let linkTarget = undefined;
                  if (isLink && name.includes(" -> ")) {
                    const linkParts = name.split(" -> ");
                    actualName = linkParts[0];
                    linkTarget = linkParts[1];
                  }

                  files.push({
                    name: actualName,
                    type: isDirectory ? "directory" : isLink ? "link" : "file",
                    size: isDirectory ? undefined : size,
                    modified: dateStr,
                    modifiedTimestamp: parseLsDateToTimestamp(dateStr),
                    permissions,
                    owner,
                    group,
                    linkTarget,
                    path: `${sshPath.endsWith("/") ? sshPath : sshPath + "/"}${actualName}`,
                    executable:
                      !isDirectory && !isLink
                        ? isExecutableFile(permissions, actualName)
                        : false,
                  });
                }
              }

              // ls -la always lists "." itself. Without it the output was
              // something else, so say so instead of showing an empty folder.
              if (files.length === 0 && !sawSelf) {
                const detail =
                  (errorData || data).trim().split("\n")[0]?.slice(0, 200) ||
                  "no output";
                ctx.log.warn(
                  `listFiles got no listing for ${sshPath}: ${detail}`,
                );
                return finish(422, {
                  error: `Could not read this folder: ${detail}`,
                  listFailed: true,
                });
              }

              finish(200, { files, path: sshPath });
            });
          },
        );
      } catch (execErr: unknown) {
        release();
        const errMsg = getErrorMessage(execErr);
        ctx.log.error(`Fallback listFiles exec failed: ${errMsg}`);
        return finish(500, { error: errMsg });
      }
    };

    const tryWithSudo = () => {
      try {
        const escapedPath = escapeSingleQuoted(sshPath);
        const sudoCommand = sudoStdinCommand(
          `/bin/ls -la --color=never '${escapedPath}'`,
        );

        execCollected(sshConn, sudoCommand, (err, stream) => {
          if (err) {
            release();
            ctx.log.error("SSH sudo listFiles error:", err);
            return finish(500, { error: err.message });
          }

          let data = "";
          let errorData = "";

          // stdin, not argv: keeps the password out of the process list
          stream.write(sudoStdin(sudoPassword));

          stream.on("data", (chunk: Buffer) => {
            data += chunk.toString();
          });

          stream.stderr.on("data", (chunk: Buffer) => {
            errorData += chunk.toString();
          });

          stream.on("close", (code) => {
            release();

            data = stripSudoPrompts(data);

            if (isSudoPasswordRejected(data, errorData)) {
              if (sshConn.sudoPassword === sudoPassword) {
                sshConn.sudoPassword = undefined;
              }
              return finish(403, {
                error: "Sudo authentication failed. Please try again.",
                needsSudo: true,
                sudoFailed: true,
                path: sshPath,
              });
            }

            if (code !== 0 && !data.trim()) {
              ctx.log.error(
                `SSH sudo listFiles failed with code ${code}: ${errorData.replace(/\n/g, " ").trim()}`,
              );
              return finish(422, {
                error: `Sudo command failed: ${(errorData || data).trim().slice(0, 300)}`,
                listFailed: true,
              });
            }

            const lines = data.split("\n").filter((line) => line.trim());
            const files: Array<{
              name: string;
              type: string;
              size: number | undefined;
              modified: string;
              modifiedTimestamp: number;
              permissions: string;
              owner: string;
              group: string;
              linkTarget: string | undefined;
              path: string;
              executable: boolean;
            }> = [];

            for (let i = 1; i < lines.length; i++) {
              const line = lines[i];
              const parts = line.split(/\s+/);
              if (parts.length >= 9) {
                const permissions = parts[0];
                const owner = parts[2];
                const group = parts[3];
                const size = parseInt(parts[4], 10);

                let dateStr = "";
                const nameStartIndex = 8;

                if (parts[5] && parts[6] && parts[7]) {
                  dateStr = `${parts[5]} ${parts[6]} ${parts[7]}`;
                }

                const name = parts.slice(nameStartIndex).join(" ");
                const isDirectory = permissions.startsWith("d");
                const isLink = permissions.startsWith("l");

                if (name === "." || name === ".." || isPathCheckMarker(name))
                  continue;

                let actualName = name;
                let linkTarget = undefined;
                if (isLink && name.includes(" -> ")) {
                  const linkParts = name.split(" -> ");
                  actualName = linkParts[0];
                  linkTarget = linkParts[1];
                }

                files.push({
                  name: actualName,
                  type: isDirectory ? "directory" : isLink ? "link" : "file",
                  size: isDirectory ? undefined : size,
                  modified: dateStr,
                  modifiedTimestamp: parseLsDateToTimestamp(dateStr),
                  permissions,
                  owner,
                  group,
                  linkTarget,
                  path: `${sshPath.endsWith("/") ? sshPath : sshPath + "/"}${actualName}`,
                  executable:
                    !isDirectory && !isLink
                      ? isExecutableFile(permissions, actualName)
                      : false,
                });
              }
            }

            finish(200, { files, path: sshPath });
          });
        });
      } catch (execErr: unknown) {
        release();
        const errMsg = getErrorMessage(execErr);
        ctx.log.error(`Sudo listFiles exec failed: ${errMsg}`);
        return finish(500, { error: errMsg });
      }
    };

    // SCP legacy mode is for hosts without an SFTP server: list with ls.
    if (sshConn.scpLegacy) tryFallbackMethod();
    else trySFTP();
    return sendJson(await promise);
  });
}
