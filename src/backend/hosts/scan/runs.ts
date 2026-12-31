/**
 * The scan each user is running or last ran. Kept in memory only: a scan is a
 * one time look, and nothing is saved until hosts are added from it.
 */

import { reverse } from "node:dns/promises";
import { jobs } from "../../jobs/jobs.js";
import { coreTimers } from "../../schedule/timers.js";
import { sshLogger } from "../../logging/logger.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { withTimeout } from "../../utils/with-timeout.js";
import { directDialer, sshDialer, type Dialer } from "./dial.js";
import { identify } from "./probe.js";
import { ScanRefused } from "./targets.js";
import type { ScanPort, ScanRun } from "../../../types/host-scan.js";

/** Scans at once on the whole server. */
const MAX_RUNNING = 3;
/** How long a finished scan can still be added from. */
const KEEP_MS = 60 * 60 * 1000;

export type FoundRow = {
  address: string;
  name: string | null;
  ports: ScanPort[];
};

export interface Run extends Omit<ScanRun, "rows"> {
  found: Map<string, FoundRow>;
  abort: AbortController;
  endedAt: number | null;
}

const runs = new Map<string, Run>();

coreTimers.every(10 * 60 * 1000, () => {
  for (const [userId, run] of runs) {
    if (run.endedAt && Date.now() - run.endedAt > KEEP_MS) runs.delete(userId);
  }
});

export const currentRun = (userId: string) => runs.get(userId) ?? null;

export function stopRun(userId: string): boolean {
  const run = runs.get(userId);
  if (run?.state !== "running") return false;
  run.abort.abort();
  return true;
}

/** Throws when this user or the server has no room for another scan. */
export function assertRoom(userId: string): void {
  if (runs.get(userId)?.state === "running") throw new ScanRefused("busy");
  const running = [...runs.values()].filter((run) => run.state === "running");
  if (running.length >= MAX_RUNNING) throw new ScanRefused("busy");
}

async function reverseName(address: string): Promise<string | null> {
  try {
    const names = await withTimeout(reverse(address), 1500, "timeout");
    return names[0]?.replace(/\.$/, "") ?? null;
  } catch {
    return null;
  }
}

async function scan(
  run: Run,
  dialer: Dialer,
  addresses: string[],
  onProgress: () => void,
): Promise<void> {
  const names: Promise<void>[] = [];
  let next = 0;
  const count = addresses.length * run.ports.length;
  const worker = async () => {
    while (next < count && !run.abort.signal.aborted && !dialer.failure()) {
      // Ports on the outside, so one machine is not hit on all at once.
      const index = next++;
      const port = run.ports[Math.floor(index / addresses.length)];
      const address = addresses[index % addresses.length];
      const stream = await dialer.open(address, port);
      if (stream && !run.abort.signal.aborted) {
        const found = await identify(stream, port);
        let row = run.found.get(address);
        if (!row) {
          row = { address, name: null, ports: [] };
          run.found.set(address, row);
          const named = row;
          names.push(
            reverseName(address).then((name) => void (named.name = name)),
          );
        }
        row.ports.push(found);
        row.ports.sort((a, b) => a.port - b.port);
      } else {
        stream?.destroy();
      }
      run.done++;
      onProgress();
    }
  };
  await Promise.all(Array.from({ length: dialer.concurrency }, worker));
  await Promise.all(names);
  const failure = dialer.failure();
  if (failure) throw failure;
}

/** Starts a scan as a job. The route has checked the range and the rights. */
export async function startRun(input: {
  userId: string;
  range: string;
  addresses: string[];
  ports: number[];
  viaHostId: number | null;
  dial?: Dialer;
}): Promise<Run> {
  const { userId, range, addresses, ports, viaHostId } = input;
  assertRoom(userId);
  const abort = new AbortController();
  const run: Run = {
    state: "running",
    error: null,
    range,
    ports,
    viaHostId,
    done: 0,
    total: addresses.length * ports.length,
    found: new Map(),
    abort,
    endedAt: null,
  };
  const previous = runs.get(userId);
  // Held before connecting, so a second request can't start beside it.
  runs.set(userId, run);
  let dialer: Dialer;
  try {
    dialer =
      input.dial ??
      (viaHostId ? await sshDialer(viaHostId, userId) : directDialer());
  } catch (error) {
    if (previous) runs.set(userId, previous);
    else runs.delete(userId);
    throw error;
  }
  const job = jobs.start({
    ownerId: userId,
    kind: "network-scan",
    featureId: "hosts",
    title: { key: "networkScan.job.title", params: { range } },
    link: { tabType: "hosts" },
    hostIds: viaHostId ? [viaHostId] : [],
    persist: true,
    stop: () => abort.abort(),
  });
  const progress = () =>
    job.update({
      progress: { done: run.done, total: run.total, unit: "items" },
    });
  void scan(run, dialer, addresses, progress)
    .then(
      () => {
        const detail = {
          key: "networkScan.job.found",
          params: { count: run.found.size },
        };
        if (abort.signal.aborted) {
          run.state = "stopped";
          job.stopped(detail);
        } else {
          run.state = "done";
          job.done(detail);
        }
      },
      (error: unknown) => {
        run.state = "failed";
        run.error = error instanceof ScanRefused ? error.code : "failed";
        sshLogger.warn("A network scan failed", {
          operation: "network_scan",
          userId,
          error: getErrorMessage(error),
        });
        job.fail({ key: `networkScan.error.${run.error}` });
      },
    )
    .finally(() => {
      run.endedAt = Date.now();
      dialer.close();
    });
  return run;
}

/** Test seam. */
export function resetRuns(): void {
  runs.clear();
}
