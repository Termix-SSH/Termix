import type { SSHSession } from "./session.js";
import {
  updateTransfer,
  activeTransfers,
  createTransferShouldAbort,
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
  type TransferReconnectContext,
  type TransferSides,
} from "./transfer-sessions.js";
import { randomUUID } from "crypto";
import { shellQuote } from "../../../types/shell-quote.js";
import { performance } from "node:perf_hooks";
import { transferFileData } from "./transfer-copy-segments.js";
import type { TransferResult } from "./transfer-methods.js";
import { throughStage, type TransferPlan } from "./transfer-stage.js";
import { verifyTransferredFile } from "./transfer-verify.js";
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
  sourceSession: SSHSession,
  destSession: SSHSession,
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
  sourceSession: SSHSession,
  endpoint: DirectTransferEndpoint,
): string {
  return `${sourceSession.username ?? ""}@${sourceSession.ip}->${endpoint.username}@${endpoint.host}:${endpoint.port}`;
}

export function transferProfileKey(
  sourceSession: SSHSession,
  destSession: SSHSession,
  userId: string,
): string {
  return `${userId}:${sourceSession.username ?? ""}@${sourceSession.ip ?? "local"}:${sourceSession.port ?? 22}->${destSession.username ?? ""}@${destSession.ip ?? "local"}:${destSession.port ?? 22}`;
}

async function benchmarkTransferRoutes(
  { deps, transferId, profileKey }: TransferReconnectContext,
  sides: TransferSides,
  endpoint: DirectTransferEndpoint,
): Promise<{ useDirect: boolean; directMs?: number; relayMs?: number }> {
  const { sourceSession, destSession } = sides;
  const key = directRouteKey(sourceSession, endpoint);
  const cached = directRouteCache.get(key);
  if (cached) return cached;
  const learned = profileKey
    ? getRecentDirectRouteDecision(profileKey, DIRECT_ROUTE_CACHE_MS)
    : undefined;
  if (learned) {
    directRouteCache.set(key, learned);
    return learned;
  }

  updateTransfer(transferId, { phase: "benchmarking" });
  const probe = await execCommand(
    deps,
    sourceSession,
    `command -v rsync >/dev/null && ${buildDirectProbeCommand(endpoint)}`,
    { timeoutMs: 8000 },
  ).catch(() => ({ code: 1, stderr: "" }));
  if (probe.code !== 0) {
    const result = { useDirect: false };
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

    const relayStart = performance.now();
    const relayDeadline = Date.now() + 15000;
    await transferFileData({
      sides,
      sourcePath: sourceProbe,
      destPath: relayProbe,
      fileSize: DIRECT_BENCHMARK_BYTES,
      shouldAbort: () => Date.now() >= relayDeadline,
    });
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
    const result = { useDirect: false };
    directRouteCache.set(key, result);
    return result;
  } finally {
    await cleanup();
  }
}

/** Copies with rsync from host to host when that is faster than the relay. */
export async function tryAdaptiveDirectTransfer(
  plan: TransferPlan,
  sides: TransferSides,
  totalBytes: number,
): Promise<TransferResult | "skipped" | "failed"> {
  const { reconnect, roots, scan } = plan;
  const { deps, transferId, profileKey } = reconnect;
  const { sourceSession, destSession } = sides;
  const endpoint = getDirectEndpoint(sourceSession, destSession);
  if (!endpoint || !shouldBenchmarkDirectTransfer(totalBytes)) return "skipped";

  // The hosts talk to each other there, out of reach of the speed limit.
  const flow = speedLimits.flow(reconnect.userId, transferId);
  const limited = await flow.limited();
  flow.close();
  if (limited) return "skipped";

  const route = await benchmarkTransferRoutes(reconnect, sides, endpoint);
  if (!route.useDirect) return "skipped";

  const recordOutcome = (failed: boolean) => {
    if (profileKey)
      recordDirectRouteOutcome(
        profileKey,
        failed,
        Date.now(),
        DIRECT_ROUTE_CACHE_MS,
      );
  };
  updateTransfer(transferId, {
    method: "direct_rsync",
    phase: "transferring",
    bytesTransferred: 0,
    totalBytes,
  });
  const transferStart = performance.now();
  let outputBuffer = "";

  try {
    await throughStage(plan, async ({ files, at }) => {
      const result = await execCommand(
        deps,
        sourceSession,
        buildDirectRsyncCommand(
          endpoint,
          roots.map(({ sourcePath }) => sourcePath),
          files,
          true,
        ),
        {
          shouldAbort: createTransferShouldAbort(transferId),
          onOutput: (chunk) => {
            outputBuffer = `${outputBuffer}${chunk.toString()}`.slice(-2048);
            const matches = [...outputBuffer.matchAll(/([\d,]+)\s+(\d+)%/g)];
            const bytes = Number(matches.at(-1)?.[1].replace(/,/g, ""));
            if (Number.isFinite(bytes))
              updateTransfer(transferId, { bytesTransferred: bytes });
          },
        },
      );
      if (result.code !== 0)
        throw new Error(result.stderr || "Direct rsync transfer failed");
      for (const { kind, sourcePath } of scan.entries)
        if (kind === "file")
          await verifyTransferredFile(reconnect, sourcePath, at(sourcePath));
    });
    recordOutcome(false);
    const transferMs = performance.now() - transferStart;
    return {
      status: "success",
      phase: "verifying",
      bytesTransferred: totalBytes,
      timings: {
        ...activeTransfers.get(transferId)?.timings,
        transferMs,
        transferBytes: totalBytes,
        endToEndMbPerSec: computeTransferMbPerSec(totalBytes, transferMs),
      },
    };
  } catch (error) {
    if (error instanceof TransferCancelledError) throw error;
    pluginCtx().log.warn(
      `Direct transfer failed, falling back to relay: ${transferId} (${getErrorMessage(error, "Direct transfer failed")})`,
    );
    recordOutcome(true);
    directRouteCache.set(directRouteKey(sourceSession, endpoint), {
      useDirect: false,
    });
    return "failed";
  }
}
