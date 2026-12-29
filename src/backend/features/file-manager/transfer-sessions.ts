import { setTimeout as sleep } from "node:timers/promises";
import { type HostTransferDeps, type SFTPWrapper } from "./transfer-state.js";
import type { SSHSession } from "./session.js";
import { pluginCtx } from "./plugin-ctx.js";
import {
  type TransferPlatform,
  inferPlatformFromPath,
  dirname,
} from "./transfer-paths.js";
import { TransferCancelledError } from "./transfer-errors.js";
import { ensureDirectoryTreeSftp } from "./transfer-sftp-dir.js";
import { isRootOnlyPath } from "./transfer-host-utils.js";

/** Short backoff before opening fresh dedicated SSH sessions. */
const RESET_DELAYS_MS = [1000, 2000, 3000];

export interface TransferReconnectContext {
  deps: HostTransferDeps;
  userId: string;
  browseSourceSessionId: string;
  browseDestSessionId: string;
  dedicatedSourceSessionId: string;
  dedicatedDestSessionId: string;
  transferId: string;
  profileKey?: string;
}

/** Both ends of a transfer, as they are connected right now. */
export interface TransferSides {
  sourceSession: SSHSession;
  destSession: SSHSession;
  sourceSftp: SFTPWrapper;
  destSftp: SFTPWrapper;
}

/** Opens both ends, or hands out the open ones. A lane has its own pair. */
export async function openTransferSides(
  { deps, ...ctx }: TransferReconnectContext,
  lane = "",
): Promise<TransferSides> {
  const open = (browseId: string, id: string) =>
    deps.openDedicatedTransferSession(
      browseId,
      id + lane,
      ctx.userId,
      ctx.transferId,
    );
  const [sourceSession, destSession] = await Promise.all([
    open(ctx.browseSourceSessionId, ctx.dedicatedSourceSessionId),
    open(ctx.browseDestSessionId, ctx.dedicatedDestSessionId),
  ]);
  const [sourceSftp, destSftp] = await Promise.all([
    deps.getSessionSftp(sourceSession),
    deps.getSessionSftp(destSession),
  ]);
  return { sourceSession, destSession, sourceSftp, destSftp };
}

/** The same ends while they are connected, else new ones. */
export async function liveSides(
  ctx: TransferReconnectContext,
  sides: TransferSides,
): Promise<TransferSides> {
  return sides.sourceSession.isConnected && sides.destSession.isConnected
    ? sides
    : openTransferSides(ctx);
}

export function closeTransferSides(
  { deps, ...ctx }: TransferReconnectContext,
  lane = "",
): void {
  deps.closeDedicatedTransferSession(
    ctx.userId,
    ctx.dedicatedSourceSessionId + lane,
  );
  deps.closeDedicatedTransferSession(
    ctx.userId,
    ctx.dedicatedDestSessionId + lane,
  );
}

/** Closes both ends after a failure and waits a little before the next try. */
export async function dropTransferSides(
  ctx: TransferReconnectContext,
  attempt: number,
  reason: string,
  lane = "",
): Promise<void> {
  pluginCtx().log.warn(
    `Resetting transfer SSH sessions: ${ctx.transferId}${lane} (attempt=${attempt}, reason=${reason})`,
  );
  closeTransferSides(ctx, lane);
  await sleep(RESET_DELAYS_MS[attempt - 1] ?? 3000);
}

export async function detectTransferPlatform(
  deps: HostTransferDeps,
  session: SSHSession,
  pathHints: string[] = [],
): Promise<TransferPlatform> {
  if (session.transferPlatform) return session.transferPlatform;

  for (const path of pathHints) {
    const inferred = inferPlatformFromPath(path);
    if (inferred === "windows") {
      session.transferPlatform = "windows";
      return "windows";
    }
  }

  try {
    const { code } = await execCommand(deps, session, "uname -s");
    if (code === 0) {
      session.transferPlatform = "unix";
      return "unix";
    }
  } catch {
    /* not unix */
  }

  try {
    const { code } = await execCommand(
      deps,
      session,
      'cmd /c "if defined OS (exit 0) else (exit 1)"',
    );
    if (code === 0) {
      session.transferPlatform = "windows";
      return "windows";
    }
  } catch {
    /* not cmd */
  }

  try {
    const { code } = await execCommand(
      deps,
      session,
      "powershell -NoProfile -Command \"if ($IsWindows -or $env:OS -like 'Windows*') { exit 0 } else { exit 1 }\"",
    );
    if (code === 0) {
      session.transferPlatform = "windows";
      return "windows";
    }
  } catch {
    /* not powershell */
  }

  session.transferPlatform = "unix";
  return "unix";
}

export function execCommand(
  deps: HostTransferDeps,
  session: SSHSession,
  command: string,
  options: {
    shouldAbort?: () => boolean;
    onOutput?: (chunk: Buffer) => void;
    timeoutMs?: number;
  } = {},
): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    deps.execChannel(session, command, (err, stream) => {
      if (err) {
        reject(err);
        return;
      }
      let settled = false;
      const startedAt = Date.now();
      let stderr = "";
      const abortTimer =
        options.shouldAbort || options.timeoutMs
          ? setInterval(() => {
              const timedOut =
                options.timeoutMs !== undefined &&
                Date.now() - startedAt >= options.timeoutMs;
              if ((!options.shouldAbort?.() && !timedOut) || settled) return;
              settled = true;
              clearInterval(abortTimer);
              stream.signal("KILL");
              stream.close();
              reject(
                timedOut
                  ? new Error(`Command timed out after ${options.timeoutMs}ms`)
                  : new TransferCancelledError(),
              );
            }, 250)
          : undefined;
      stream.on("data", (data: Buffer) => {
        options.onOutput?.(data);
      });
      stream.stderr.on("data", (data: Buffer) => {
        stderr += data.toString();
        options.onOutput?.(data);
      });
      stream.on("close", (code: number | null) => {
        if (settled) return;
        settled = true;
        if (abortTimer) clearInterval(abortTimer);
        resolve({ code: code ?? -1, stderr });
      });
      stream.on("error", (streamErr: Error) => {
        if (settled) return;
        settled = true;
        if (abortTimer) clearInterval(abortTimer);
        reject(streamErr);
      });
    });
  });
}

export async function checkTarAvailable(
  deps: HostTransferDeps,
  session: SSHSession,
): Promise<boolean> {
  const platform = await detectTransferPlatform(deps, session);
  if (platform === "windows") return false;

  try {
    const { code } = await execCommand(deps, session, "command -v tar");
    return code === 0;
  } catch {
    return false;
  }
}

export async function ensureDestDirectory(
  deps: HostTransferDeps,
  destSession: SSHSession,
  dirPath: string,
  onMade?: (path: string) => void,
): Promise<void> {
  const destSftp = await deps.getSessionSftp(destSession);
  await ensureDirectoryTreeSftp(destSftp, dirPath, new Set(), onMade);
}

export async function ensureDestParentForFile(
  deps: HostTransferDeps,
  destSession: SSHSession,
  filePath: string,
  onMade?: (path: string) => void,
): Promise<void> {
  const parent = dirname(filePath);
  if (!parent || isRootOnlyPath(parent)) return;
  await ensureDestDirectory(deps, destSession, parent, onMade);
}
