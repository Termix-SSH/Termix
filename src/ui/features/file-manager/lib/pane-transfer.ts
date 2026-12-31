import type { FileItem } from "../host-types";
import {
  resolveNameConflicts,
  type ConflictChoice,
  type NameConflict,
  type NamedItem,
} from "./name-conflicts";

/** What a side shows: a host's files or this computer's. */
export type SideSource = { kind: "host"; hostId: number } | { kind: "local" };

export type SideId = "left" | "right";

export function sourceValue(source: SideSource | null): string {
  if (!source) return "";
  return source.kind === "local" ? "local" : `host:${source.hostId}`;
}

export function parseSourceValue(value: string): SideSource | null {
  if (value === "local") return { kind: "local" };
  const id = Number(value.replace(/^host:/, ""));
  return value.startsWith("host:") && Number.isInteger(id) && id > 0
    ? { kind: "host", hostId: id }
    : null;
}

/** One side of the SFTP page: a host's files, this computer, or nothing yet. */
export type PaneEnd =
  | { kind: "host"; hostId: number; sessionId: string | null; path: string }
  | { kind: "local"; path: string | null }
  | { kind: "none" };

export type TransferRoute =
  "between-hosts" | "same-host" | "upload" | "download" | "none";

/** How files get from one side to the other, or "none" when they can't. */
export function transferRoute(from: PaneEnd, to: PaneEnd): TransferRoute {
  if (from.kind === "host" && to.kind === "host") {
    if (!from.sessionId || !to.sessionId) return "none";
    return from.sessionId === to.sessionId ? "same-host" : "between-hosts";
  }
  if (from.kind === "local" && to.kind === "host") {
    return from.path && to.sessionId ? "upload" : "none";
  }
  if (from.kind === "host" && to.kind === "local") {
    return from.sessionId && to.path ? "download" : "none";
  }
  return "none";
}

/** Only copies between two hosts or inside one host can move. */
export function canMove(route: TransferRoute): boolean {
  return route === "between-hosts" || route === "same-host";
}

function trimDir(dir: string): string {
  return dir.replace(/\/+$/, "") || "/";
}

export function childPath(dir: string, name: string): string {
  const base = trimDir(dir);
  return base === "/" ? `/${name}` : `${base}/${name}`;
}

/** True when the folder is one of the items or sits inside one. */
export function targetInsideSource(paths: string[], dir: string): boolean {
  const target = trimDir(dir);
  return paths.some((path) => {
    const source = trimDir(path);
    return target === source || target.startsWith(`${source}/`);
  });
}

export interface HostCopyApi {
  listFiles: (sessionId: string, dir: string) => Promise<NamedItem[]>;
  copyOnHost: (
    sessionId: string,
    operation: "copy" | "cut",
    dir: string,
    items: { source: string; name: string; overwrite: boolean }[],
  ) => Promise<boolean[]>;
  /** Starts a copy between hosts and waits for its job to end. */
  copyBetween: (input: {
    sourceSessionId: string;
    paths: string[];
    destSessionId: string;
    destPath: string;
    move: boolean;
  }) => Promise<"done" | "failed">;
  makeFolder: (sessionId: string, dir: string, name: string) => Promise<void>;
  moveItem: (sessionId: string, from: string, to: string) => Promise<void>;
  removeFolder: (sessionId: string, path: string) => Promise<void>;
}

export type HostCopyResult =
  | "done"
  | "partial"
  | "failed"
  | "cancelled"
  | "inside-source"
  | "type-mismatch"
  | "nothing";

/**
 * Copies or moves items from one host folder to another. Name clashes are
 * asked about before anything is written; "apply to all" answers the rest.
 */
export async function copyBetweenPanes(
  api: HostCopyApi,
  input: {
    from: { sessionId: string };
    to: { sessionId: string; dir: string };
    items: FileItem[];
    move: boolean;
    ask: (conflict: NameConflict) => Promise<ConflictChoice | null>;
    /** Every question is answered; the copy itself starts now. */
    onPlanned?: () => void;
    tempName?: () => string;
  },
): Promise<HostCopyResult> {
  const { from, to, move, ask } = input;
  const dir = trimDir(to.dir);
  const sameHost = from.sessionId === to.sessionId;
  if (
    sameHost &&
    targetInsideSource(
      input.items
        .filter((item) => item.type === "directory")
        .map((i) => i.path),
      dir,
    )
  ) {
    return "inside-source";
  }
  // Moving a thing onto itself does nothing.
  const items = input.items.filter(
    (item) => !(sameHost && move && item.path === childPath(dir, item.name)),
  );
  if (items.length === 0) return "nothing";

  const existing = await api.listFiles(to.sessionId, dir);
  const plan = await resolveNameConflicts(
    items,
    existing,
    ask,
    (item) => sameHost && !move && item.path === childPath(dir, item.name),
  );
  input.onPlanned?.();
  if (!plan) return "cancelled";
  if (plan.length === 0) return "nothing";
  if (
    plan.some(
      ({ item, overwrite, existing: old }) =>
        overwrite &&
        old &&
        (old.type === "directory") !== (item.type === "directory"),
    )
  ) {
    return "type-mismatch";
  }

  if (sameHost) {
    const results = await api.copyOnHost(
      to.sessionId,
      move ? "cut" : "copy",
      dir,
      plan.map(({ item, name, overwrite }) => ({
        source: item.path,
        name,
        overwrite,
      })),
    );
    const ok = results.filter(Boolean).length;
    return ok === plan.length ? "done" : ok > 0 ? "partial" : "failed";
  }

  const kept = plan.filter(({ item, name }) => name === item.name);
  const renamed = plan.filter(({ item, name }) => name !== item.name);
  const outcomes: ("done" | "failed")[] = [];
  const send = (paths: string[], destPath: string) =>
    api.copyBetween({
      sourceSessionId: from.sessionId,
      paths,
      destSessionId: to.sessionId,
      destPath,
      move,
    });

  if (kept.length > 0) {
    const single = kept.length === 1 && kept[0].item.type !== "directory";
    outcomes.push(
      await send(
        kept.map(({ item }) => item.path),
        single ? childPath(dir, kept[0].item.name) : dir,
      ),
    );
  }
  for (const { item, name } of renamed) {
    if (item.type !== "directory") {
      outcomes.push(await send([item.path], childPath(dir, name)));
      continue;
    }
    // A folder always lands under its own name, so it goes through a
    // hidden folder first and is then renamed into place.
    const temp = input.tempName?.() ?? `.termix-transfer-${Date.now()}`;
    const tempDir = childPath(dir, temp);
    try {
      await api.makeFolder(to.sessionId, dir, temp);
      const outcome = await send([item.path], tempDir);
      if (outcome === "done") {
        await api.moveItem(
          to.sessionId,
          childPath(tempDir, item.name),
          childPath(dir, name),
        );
      }
      outcomes.push(outcome);
    } catch {
      outcomes.push("failed");
    } finally {
      await api.removeFolder(to.sessionId, tempDir).catch(() => undefined);
    }
  }
  const ok = outcomes.filter((outcome) => outcome === "done").length;
  return ok === outcomes.length ? "done" : ok > 0 ? "partial" : "failed";
}
