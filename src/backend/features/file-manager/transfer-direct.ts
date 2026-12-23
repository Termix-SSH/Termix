import {
  type SSHSessionLike,
  type HostTransferDeps,
  updateTransfer,
  activeTransfers,
  type TransferProgress,
  createTransferShouldAbort,
  finalizeTransfer,
} from "./transfer-state.js";
import {
  type DirectTransferEndpoint,
  isUsableDirectEndpoint,
  buildDirectProbeCommand,
  buildDirectRsyncCommand,
  shouldUseDirectTransfer,
  shouldBenchmarkDirectTransfer,
} from "./direct-transfer-routing.js";
import {
  getRecentDirectRouteDecision,
  recordDirectRouteBenchmark,
  recordDirectRouteOutcome,
} from "./transfer-tuning.js";
import {
  execCommand,
  type TransferReconnectMeta,
  ensureDestDirectory,
  ensureDestParentForFile,
} from "./transfer-sessions.js";
import { randomUUID } from "crypto";
import { shellQuote } from "../../../types/shell-quote.js";
import { performance } from "node:perf_hooks";
import { transferFileData } from "./transfer-copy-segments.js";
import { promisifySftpStat } from "./sftp-promisify.js";
import { scanSourcePathsForRouting } from "./transfer-source-scan.js";
import { type FileWorkItem, collectFileWorkItems } from "./transfer-scan.js";
import {
  verifyTransferredFile,
  deleteSourcePathsAfterSuccess,
  SourceCleanupError,
} from "./transfer-verify.js";
import { computeTransferMbPerSec } from "./transfer-stats.js";
import { TransferCancelledError } from "./transfer-errors.js";
import { pluginCtx } from "./plugin-ctx.js";
import { speedLimits } from "./speed-limit.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { ExpiringMap } from "../../utils/expiring-map.js";

const DIRECT_BENCHMARK_BYTES = 8 * 1024 * 1024;
const DIRECT_ROUTE_CACHE_MS = 10 * 60 * 1000;
const directRouteCache = new ExpiringMap<{
  useDirect: boolean;
  directMs?: number;
  relayMs?: number;
}>(DIRECT_ROUTE_CACHE_MS);

function getDirectEndpoint(
  sourceSession: SSHSessionLike,
  destSession: SSHSessionLike,
): DirectTransferEndpoint | null {
  if (
    !sourceSession.ip ||
    !destSession.ip ||
    !destSession.username ||
    !destSession.port ||
    sourceSession.transferPlatform !== "unix" ||
    destSession.transferPlatform !== "unix"
  ) {
    return null;
  }
  const endpoint = {
    host: destSession.ip,
    port: Number(destSession.port),
    username: destSession.username,
  };
  return isUsableDirectEndpoint(endpoint) ? endpoint : null;
}

function directRouteKey(
  sourceSession: SSHSessionLike,
  endpoint: DirectTransferEndpoint,
): string {
  return `${sourceSession.username ?? ""}@${sourceSession.ip}->${endpoint.username}@${endpoint.host}:${endpoint.port}`;
}

export function transferProfileKey(
  sourceSession: SSHSessionLike,
  destSession: SSHSessionLike,
  userId: string,
): string {
  return `${userId}:${sourceSession.username ?? ""}@${sourceSession.ip ?? "local"}:${sourceSession.port ?? 22}->${destSession.username ?? ""}@${destSession.ip ?? "local"}:${destSession.port ?? 22}`;
}

async function benchmarkTransferRoutes(
  deps: HostTransferDeps,
  transferId: string,
  sourceSession: SSHSessionLike,
  destSession: SSHSessionLike,
  endpoint: DirectTransferEndpoint,
  profileKey?: string,
): Promise<{ useDirect: boolean; directMs?: number; relayMs?: number }> {
  const key = directRouteKey(sourceSession, endpoint);
  const cached = directRouteCache.get(key);
  if (cached) return cached;
  const learned = profileKey
    ? getRecentDirectRouteDecision(profileKey, DIRECT_ROUTE_CACHE_MS)
    : undefined;
  if (learned) {
    const result = {
      ...learned,
    };
    directRouteCache.set(key, result);
    return result;
  }

  updateTransfer(transferId, { phase: "benchmarking" });
  const probe = await execCommand(
    deps,
    sourceSession,
    `command -v rsync >/dev/null && ${buildDirectProbeCommand(endpoint)}`,
    { timeoutMs: 8000 },
  ).catch(() => ({ code: 1, stderr: "" }));
  if (probe.code !== 0) {
    const result = {
      useDirect: false,
    };
    directRouteCache.set(key, result);
    return result;
  }

  const probeId = randomUUID();
  const sourceProbe = `/tmp/termix-route-${probeId}.bin`;
  const directProbe = `/tmp/termix-route-${probeId}.direct`;
  const relayProbe = `/tmp/termix-route-${probeId}.relay`;
  const cleanup = async () => {
    await Promise.allSettled([
      execCommand(deps, sourceSession, `rm -f ${shellQuote(sourceProbe)}`),
      execCommand(
        deps,
        destSession,
        `rm -f ${shellQuote(directProbe)} ${shellQuote(relayProbe)}`,
      ),
    ]);
  };

  try {
    const created = await execCommand(
      deps,
      sourceSession,
      `dd if=/dev/zero of=${shellQuote(sourceProbe)} bs=1048576 count=8 status=none`,
      { timeoutMs: 8000 },
    );
    if (created.code !== 0) throw new Error("Failed to create route probe");

    const directStart = performance.now();
    const direct = await execCommand(
      deps,
      sourceSession,
      buildDirectRsyncCommand(endpoint, [sourceProbe], directProbe, false),
      { timeoutMs: 15000 },
    );
    const directMs = performance.now() - directStart;
    if (direct.code !== 0) throw new Error("Direct route probe failed");

    const [sourceSftp, destSftp] = await Promise.all([
      deps.getSessionSftp(sourceSession),
      deps.getSessionSftp(destSession),
    ]);
    const relayStart = performance.now();
    const relayDeadline = Date.now() + 15000;
    await transferFileData(
      sourceSftp,
      destSftp,
      destSession,
      sourceProbe,
      relayProbe,
      DIRECT_BENCHMARK_BYTES,
      undefined,
      () => Date.now() >= relayDeadline,
    );
    const relayMs = performance.now() - relayStart;
    const profile = profileKey
      ? recordDirectRouteBenchmark(profileKey, directMs, relayMs)
      : undefined;
    const useDirect =
      shouldUseDirectTransfer(directMs, relayMs) &&
      (!profile || profile.outcomeSamples < 2 || profile.failureRate < 0.25);
    const result = {
      useDirect,
      directMs,
      relayMs,
    };
    directRouteCache.set(key, result);
    updateTransfer(transferId, {
      timings: {
        ...activeTransfers.get(transferId)?.timings,
        directBenchmarkMs: directMs,
        relayBenchmarkMs: relayMs,
      },
    });
    return result;
  } catch {
    const result = {
      useDirect: false,
    };
    directRouteCache.set(key, result);
    return result;
  } finally {
    await cleanup();
  }
}

export async function tryAdaptiveDirectTransfer(
  deps: HostTransferDeps,
  transferId: string,
  sourceSession: SSHSessionLike,
  destSession: SSHSessionLike,
  sourcePaths: string[],
  destPath: string,
  move: boolean,
  reconnectMeta: TransferReconnectMeta,
): Promise<TransferProgress | null> {
  const endpoint = getDirectEndpoint(sourceSession, destSession);
  if (!endpoint) return null;

  // The hosts talk to each other there, out of reach of the speed limit.
  const flow = speedLimits.flow(reconnectMeta.userId, transferId);
  const limited = await flow.limited();
  flow.close();
  if (limited) return null;

  const sourceSftp = await deps.getSessionSftp(sourceSession);
  const firstStats = await promisifySftpStat(sourceSftp, sourcePaths[0]);
  const destIsDirectory = sourcePaths.length > 1 || firstStats.isDirectory();
  const summary = await scanSourcePathsForRouting(
    sourceSftp,
    sourcePaths,
    transferId,
  );
  if (!shouldBenchmarkDirectTransfer(summary.totalBytes)) return null;

  const route = await benchmarkTransferRoutes(
    deps,
    transferId,
    sourceSession,
    destSession,
    endpoint,
    reconnectMeta.profileKey,
  );
  if (!route.useDirect) return null;
  if (destIsDirectory) {
    await ensureDestDirectory(deps, destSession, destPath);
  } else {
    await ensureDestParentForFile(deps, destSession, destPath);
  }

  updateTransfer(transferId, {
    method: "direct_rsync",
    phase: "transferring",
    bytesTransferred: 0,
    totalBytes: summary.totalBytes,
  });
  const transferStart = performance.now();
  let outputBuffer = "";

  try {
    const result = await execCommand(
      deps,
      sourceSession,
      buildDirectRsyncCommand(endpoint, sourcePaths, destPath, destIsDirectory),
      {
        shouldAbort: createTransferShouldAbort(transferId),
        onOutput: (chunk) => {
          outputBuffer = `${outputBuffer}${chunk.toString()}`.slice(-2048);
          const matches = [...outputBuffer.matchAll(/([\d,]+)\s+(\d+)%/g)];
          const last = matches.at(-1);
          if (!last) return;
          const bytes = Number(last[1].replace(/,/g, ""));
          if (Number.isFinite(bytes)) {
            updateTransfer(transferId, {
              bytesTransferred: Math.min(bytes, summary.totalBytes),
            });
          }
        },
      },
    );
    if (result.code !== 0) {
      throw new Error(result.stderr || "Direct rsync transfer failed");
    }

    const workItems: FileWorkItem[] = [];
    if (destIsDirectory) {
      for (const sourcePath of sourcePaths) {
        workItems.push(
          ...(await collectFileWorkItems(sourceSftp, sourcePath, destPath)),
        );
      }
    } else {
      workItems.push({
        sourcePath: sourcePaths[0],
        destPath,
        mode: firstStats.mode,
        size: firstStats.size,
      });
    }
    for (const item of workItems) {
      await verifyTransferredFile(
        deps,
        transferId,
        reconnectMeta,
        item.sourcePath,
        item.destPath,
      );
    }
    if (move) {
      await deleteSourcePathsAfterSuccess(
        deps,
        transferId,
        sourceSession,
        sourcePaths,
      );
    }

    const transferMs = performance.now() - transferStart;
    if (reconnectMeta.profileKey) {
      recordDirectRouteOutcome(
        reconnectMeta.profileKey,
        false,
        Date.now(),
        DIRECT_ROUTE_CACHE_MS,
      );
    }
    return finalizeTransfer(transferId, {
      status: "success",
      phase: "verifying",
      method: "direct_rsync",
      bytesTransferred: summary.totalBytes,
      totalBytes: summary.totalBytes,
      sourcePaths,
      destPath,
      sourceDeleted: move,
      moveRequested: move,
      integrityVerified: true,
      timings: {
        ...activeTransfers.get(transferId)?.timings,
        transferMs,
        transferBytes: summary.totalBytes,
        endToEndMbPerSec: computeTransferMbPerSec(
          summary.totalBytes,
          transferMs,
        ),
      },
    });
  } catch (error) {
    if (
      error instanceof TransferCancelledError ||
      error instanceof SourceCleanupError
    )
      throw error;
    pluginCtx().log.warn(
      `Direct transfer failed, falling back to relay: ${transferId} (${getErrorMessage(error, "Direct transfer failed")})`,
    );
    if (reconnectMeta.profileKey) {
      recordDirectRouteOutcome(
        reconnectMeta.profileKey,
        true,
        Date.now(),
        DIRECT_ROUTE_CACHE_MS,
      );
    }
    directRouteCache.set(directRouteKey(sourceSession, endpoint), {
      useDirect: false,
    });
    updateTransfer(transferId, {
      method: undefined,
      phase: "transferring",
      bytesTransferred: 0,
      integrityVerified: false,
    });
    return null;
  }
}
