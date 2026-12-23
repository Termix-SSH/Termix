import {
  type HostTransferDeps,
  type SSHSessionLike,
  type SFTPWrapper,
  updateTransfer,
} from "./transfer-state.js";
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
export const TRANSFER_SESSION_RESET_DELAYS_MS = [1000, 2000, 3000];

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

export type TransferReconnectMeta = Omit<
  TransferReconnectContext,
  "deps" | "transferId"
>;

export function buildTransferReconnectContext(
  deps: HostTransferDeps,
  transferId: string,
  meta: TransferReconnectMeta,
): TransferReconnectContext {
  return { deps, transferId, ...meta };
}

async function reconnectDedicatedTransferSessions(
  ctx: TransferReconnectContext,
  parallelWorkers = 0,
): Promise<{ sourceSession: SSHSessionLike; destSession: SSHSessionLike }> {
  pluginCtx().log.warn(
    `Reconnecting dedicated transfer SSH sessions: ${ctx.transferId} (parallelWorkers=${parallelWorkers})`,
  );

  closeAllTransferSessions(ctx.deps, ctx, parallelWorkers);

  const [sourceSession, destSession] = await Promise.all([
    ctx.deps.openDedicatedTransferSession(
      ctx.browseSourceSessionId,
      ctx.dedicatedSourceSessionId,
      ctx.userId,
      ctx.transferId,
      { allowBrowseDisconnected: true },
    ),
    ctx.deps.openDedicatedTransferSession(
      ctx.browseDestSessionId,
      ctx.dedicatedDestSessionId,
      ctx.userId,
      ctx.transferId,
      { allowBrowseDisconnected: true },
    ),
  ]);

  return { sourceSession, destSession };
}

export async function resetDedicatedTransferSessions(
  ctx: TransferReconnectContext,
  attempt: number,
  reason: string,
): Promise<{
  sourceSession: SSHSessionLike;
  destSession: SSHSessionLike;
  sourceSftp: SFTPWrapper;
  destSftp: SFTPWrapper;
}> {
  pluginCtx().log.warn(
    `Resetting transfer SSH sessions (fresh connection): ${ctx.transferId} (attempt=${attempt}, reason=${reason})`,
  );

  closeAllTransferSessions(ctx.deps, ctx, 0);

  const delayMs =
    TRANSFER_SESSION_RESET_DELAYS_MS[
      Math.min(attempt - 1, TRANSFER_SESSION_RESET_DELAYS_MS.length - 1)
    ] ?? 3000;
  await new Promise((resolve) => setTimeout(resolve, delayMs));

  const { sourceSession, destSession } =
    await reconnectDedicatedTransferSessions(ctx, 0);
  const sourceSftp = await ctx.deps.getSessionSftp(sourceSession);
  const destSftp = await ctx.deps.getSessionSftp(destSession);

  if (ctx.transferId) {
    updateTransfer(ctx.transferId, { lastActivityAt: Date.now() });
  }

  return { sourceSession, destSession, sourceSftp, destSftp };
}

export async function detectTransferPlatform(
  deps: HostTransferDeps,
  session: SSHSessionLike,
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
  session: SSHSessionLike,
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
      stream.on("close", (code: number) => {
        if (settled) return;
        settled = true;
        if (abortTimer) clearInterval(abortTimer);
        resolve({ code: code ?? 0, stderr });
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
  session: SSHSessionLike,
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
  destSession: SSHSessionLike,
  dirPath: string,
  created: Set<string> = new Set(),
): Promise<void> {
  const destSftp = await deps.getSessionSftp(destSession);
  await ensureDirectoryTreeSftp(destSftp, dirPath, created);
}

export async function ensureDestParentForFile(
  deps: HostTransferDeps,
  destSession: SSHSessionLike,
  filePath: string,
): Promise<void> {
  const parent = dirname(filePath);
  if (!parent || isRootOnlyPath(parent)) return;
  await ensureDestDirectory(deps, destSession, parent);
}

export function closeAllTransferSessions(
  deps: HostTransferDeps,
  ctx: TransferReconnectContext,
  parallelWorkers: number,
): void {
  deps.closeDedicatedTransferSession(ctx.dedicatedSourceSessionId);
  deps.closeDedicatedTransferSession(ctx.dedicatedDestSessionId);
  for (let i = 0; i < parallelWorkers; i++) {
    deps.closeDedicatedTransferSession(`${ctx.dedicatedSourceSessionId}:p${i}`);
    deps.closeDedicatedTransferSession(`${ctx.dedicatedDestSessionId}:p${i}`);
  }
}
