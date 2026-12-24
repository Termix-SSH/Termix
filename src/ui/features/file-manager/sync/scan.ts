/** Reads both folders of a sync and turns them into a plan. */
import {
  MAX_HASH_FILES,
  MAX_HASH_PATH_BYTES,
  type SyncEntry,
  type SyncTree,
} from "../../../../types/folder-sync.js";
import { ignoreLines } from "../../../../types/ignore-patterns.js";
import { runTask } from "../api/tasks-api";
import { localFileHashes, localSyncTree } from "../lib/local-files";
import { joinLocalPath, joinRemotePath } from "../local-transfer-utils.ts";
import { pairsToHash, planSync, type Hashes, type SyncPlan } from "./plan";

export type SyncDirection = "toHost" | "toComputer";
export type SyncCompare = "time" | "checksum";

export interface SyncSetup {
  localPath: string;
  remotePath: string;
  direction: SyncDirection;
  compare: SyncCompare;
  /** Patterns as typed, one per line. */
  ignore: string;
  deleteExtra: boolean;
}

export interface SyncHost {
  sessionId: string;
  hostId: number;
  name: string;
  /** Of this computer. */
  separator: string;
}

export type ScanProblem = "tooMany" | "noSftp" | "oldServer" | "failed";

export class ScanError extends Error {
  constructor(
    readonly problem: ScanProblem,
    readonly side: "local" | "remote",
    message?: string,
  ) {
    super(message ?? problem);
  }
}

export interface Scan {
  source: SyncTree;
  target: SyncTree;
  /** By path, size and time, so a second look hashes only what changed. */
  hashes: Map<string, string | null>;
  plan: SyncPlan;
}

export type ScanProgress =
  | { step: "listing"; found: number }
  | { step: "hashing"; done: number; total: number };

type TreeEvent =
  | { kind: "entries"; entries: SyncEntry[] }
  | { kind: "side"; ignoreCase: boolean; windows: boolean };

/** A file's full path on one side. */
export function pathOn(
  setup: SyncSetup,
  host: SyncHost,
  side: "local" | "remote",
  relative: string,
): string {
  return side === "remote"
    ? joinRemotePath(setup.remotePath, relative)
    : relative
        .split("/")
        .reduce(
          (dir, name) => joinLocalPath(dir, name, host.separator),
          setup.localPath,
        );
}

const isMissingRoute = (error: unknown) =>
  (error as { response?: { status?: number } }).response?.status === 404;

async function remoteTree(
  host: SyncHost,
  root: string,
  ignore: string[],
  signal: AbortSignal,
  onFound: (count: number) => void,
): Promise<SyncTree> {
  const tree: SyncTree = { entries: [], ignoreCase: false, windows: false };
  let whole = false;
  let problem: ScanProblem | null = null;
  try {
    await runTask<TreeEvent>(
      host.sessionId,
      "/listTree",
      { path: root, ignore },
      (page) => {
        for (const event of page.events) {
          if (event.kind === "side") {
            tree.ignoreCase = event.ignoreCase;
            tree.windows = event.windows;
            whole = true;
          } else for (const entry of event.entries) tree.entries.push(entry);
        }
        if (page.dropped) problem = "failed";
        if (page.error)
          problem =
            page.error === "tooMany" || page.error === "noSftp"
              ? page.error
              : "failed";
        onFound(tree.entries.length);
      },
      signal,
    );
  } catch (error) {
    signal.throwIfAborted();
    throw new ScanError(
      isMissingRoute(error) ? "oldServer" : "failed",
      "remote",
    );
  }
  signal.throwIfAborted();
  // Half a list would look like deleted files.
  if (problem || !whole) throw new ScanError(problem ?? "failed", "remote");
  return tree;
}

async function localTree(
  root: string,
  ignore: string[],
  signal: AbortSignal,
): Promise<SyncTree> {
  try {
    return await localSyncTree(root, ignore, signal);
  } catch (error) {
    signal.throwIfAborted();
    throw new ScanError(
      (error as { code?: string }).code === "tooMany" ? "tooMany" : "failed",
      "local",
    );
  }
}

export function readSource(
  setup: SyncSetup,
  host: SyncHost,
  signal: AbortSignal,
): Promise<SyncTree> {
  const ignore = ignoreLines(setup.ignore);
  return setup.direction === "toHost"
    ? localTree(setup.localPath, ignore, signal)
    : remoteTree(host, setup.remotePath, ignore, signal, () => {});
}

async function remoteHashes(
  host: SyncHost,
  paths: string[],
  signal: AbortSignal,
): Promise<Array<string | null>> {
  const hashes: Array<string | null> = paths.map(() => null);
  let failed = false;
  await runTask<{ kind: "hash"; index: number; hash: string | null }>(
    host.sessionId,
    "/hashFiles",
    { paths },
    (page) => {
      for (const { index, hash } of page.events) hashes[index] = hash;
      if (page.error || page.dropped) failed = true;
    },
    signal,
  );
  signal.throwIfAborted();
  if (failed) throw new ScanError("failed", "remote");
  return hashes;
}

/** Groups small enough for one request. */
export function hashBatches<T extends { path: string }>(items: T[]): T[][] {
  const batches: T[][] = [];
  let bytes = 0;
  for (const item of items) {
    const size = item.path.length * 3;
    const last = batches.at(-1);
    if (
      !last ||
      last.length >= MAX_HASH_FILES ||
      bytes + size > MAX_HASH_PATH_BYTES
    ) {
      batches.push([item]);
      bytes = size;
    } else {
      last.push(item);
      bytes += size;
    }
  }
  return batches;
}

const hashKey = (side: string, entry: SyncEntry) =>
  `${side}\0${entry.path}\0${entry.size}\0${entry.modified}`;

async function hashSide(
  setup: SyncSetup,
  host: SyncHost,
  side: "local" | "remote",
  entries: SyncEntry[],
  known: Map<string, string | null>,
  signal: AbortSignal,
  onHashed: (count: number) => void,
): Promise<Map<string, string | null>> {
  const missing = entries.filter(
    (entry) => known.get(hashKey(side, entry)) == null,
  );
  onHashed(entries.length - missing.length);
  for (const batch of hashBatches(missing)) {
    const paths = batch.map((entry) => pathOn(setup, host, side, entry.path));
    const hashes =
      side === "remote"
        ? await remoteHashes(host, paths, signal)
        : await localFileHashes(paths, signal);
    batch.forEach((entry, i) => known.set(hashKey(side, entry), hashes[i]));
    onHashed(batch.length);
  }
  return new Map(
    entries.map((entry) => [
      entry.path,
      known.get(hashKey(side, entry)) ?? null,
    ]),
  );
}

export async function scan(
  setup: SyncSetup,
  host: SyncHost,
  signal: AbortSignal,
  onProgress: (progress: ScanProgress) => void = () => {},
  /** An earlier scan, whose hashes are used again. */
  before?: Scan,
): Promise<Scan> {
  const ignore = ignoreLines(setup.ignore);
  const [local, remote] = await Promise.all([
    localTree(setup.localPath, ignore, signal),
    remoteTree(host, setup.remotePath, ignore, signal, (found) =>
      onProgress({ step: "listing", found }),
    ),
  ]);
  const up = setup.direction === "toHost";
  const source = up ? local : remote;
  const target = up ? remote : local;
  const hashes = before?.hashes ?? new Map<string, string | null>();
  let sides: Hashes | undefined;
  if (setup.compare === "checksum") {
    const pairs = pairsToHash(source, target);
    const total = pairs.length * 2;
    let done = 0;
    const count = (more: number) =>
      onProgress({ step: "hashing", done: (done += more), total });
    const [a, b] = await Promise.all([
      hashSide(
        setup,
        host,
        up ? "local" : "remote",
        pairs.map((pair) => pair.source),
        hashes,
        signal,
        count,
      ),
      hashSide(
        setup,
        host,
        up ? "remote" : "local",
        pairs.map((pair) => pair.target),
        hashes,
        signal,
        count,
      ),
    ]);
    sides = { source: a, target: b };
  }
  return { source, target, hashes, plan: planSync(source, target, sides) };
}
