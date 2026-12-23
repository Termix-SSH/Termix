/**
 * Decides what a one way folder sync does. Pure: two lists in, a plan out, so
 * the preview and the run can never disagree.
 */
import type { SyncEntry, SyncTree } from "../../../../types/folder-sync.js";
import { assertSafeLocalComponent } from "../local-transfer-utils.ts";

/** FAT keeps times in steps of two seconds. */
const TIME_STEP_MS = 2000;
/** Clocks with another time zone or summer time differ by whole quarters. */
const QUARTER_MS = 15 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

export type SkipReason =
  | "ignored"
  | "link"
  | "special"
  | "unread"
  /** Two names that are one file on the other side. */
  | "sameName"
  /** A name Windows does not allow. */
  | "badName"
  /** A file on one side and a folder on the other. */
  | "typeClash";

export interface SyncCopy {
  /** Below the source folder. */
  from: string;
  /** Below the target folder. Differs only when the target spells it differently. */
  to: string;
  size: number;
  modified: number;
  replace: boolean;
  /** The file it replaces is newer. */
  targetNewer?: boolean;
}

export interface SyncRemove {
  path: string;
  folder: boolean;
  files: number;
  size: number;
}

export interface SyncSkip {
  path: string;
  reason: SkipReason;
}

export interface SyncPlan {
  folders: string[];
  copies: SyncCopy[];
  /** Extra things on the target, listed whether or not they are deleted. */
  extras: SyncRemove[];
  skipped: SyncSkip[];
  same: number;
  sourceFiles: number;
  targetFiles: number;
  /** Times differ by this much on most files, taken as another clock. */
  shiftMs: number;
}

export interface Pair {
  source: SyncEntry;
  target: SyncEntry;
}

export interface Hashes {
  source: ReadonlyMap<string, string | null>;
  target: ReadonlyMap<string, string | null>;
}

interface Node {
  name: string;
  entry: SyncEntry;
  children: Node[];
}

function toNodes(tree: SyncTree): Node[] {
  const top: Node[] = [];
  const byPath = new Map<string, Node>();
  const unread = new Set<string>();
  for (const entry of tree.entries) {
    if (entry.unread) {
      unread.add(entry.path);
      continue;
    }
    const name = entry.path.slice(entry.path.lastIndexOf("/") + 1);
    byPath.set(entry.path, { name, entry, children: [] });
  }
  for (const [path, node] of byPath) {
    if (unread.has(path)) node.entry = { ...node.entry, unread: true };
    const cut = path.lastIndexOf("/");
    if (cut < 0) top.push(node);
    else byPath.get(path.slice(0, cut))?.children.push(node);
  }
  return top;
}

function fitsTarget(name: string, windows: boolean): boolean {
  try {
    assertSafeLocalComponent(name, windows ? "\\" : "/");
    return true;
  } catch {
    return false;
  }
}

/** Why an entry is left alone on whichever side it is, or null. */
function leftAlone(entry: SyncEntry): SkipReason | null {
  if (entry.ignored) return "ignored";
  if (entry.unread) return "unread";
  if (entry.type === "link") return "link";
  if (entry.type === "other") return "special";
  return null;
}

/**
 * The time most of the files that could be the same differ by, when that is a
 * whole number of quarter hours. One file alone proves nothing.
 */
export function clockShift(pairs: Pair[]): number {
  const seen = new Map<number, number>();
  let candidates = 0;
  for (const { source, target } of pairs) {
    if (source.size !== target.size) continue;
    candidates++;
    const diff = target.modified - source.modified;
    const shift = Math.round(diff / QUARTER_MS) * QUARTER_MS;
    if (
      shift === 0 ||
      Math.abs(shift) > DAY_MS ||
      Math.abs(diff - shift) > TIME_STEP_MS
    )
      continue;
    seen.set(shift, (seen.get(shift) ?? 0) + 1);
  }
  for (const [shift, count] of seen) {
    if (count >= 2 && count * 2 > candidates) return shift;
  }
  return 0;
}

interface Walked {
  folders: string[];
  created: SyncCopy[];
  pairs: Pair[];
  extras: SyncRemove[];
  skipped: SyncSkip[];
  sourceFiles: number;
  targetFiles: number;
}

function walk(source: SyncTree, target: SyncTree): Walked {
  const out: Walked = {
    folders: [],
    created: [],
    pairs: [],
    extras: [],
    skipped: [],
    sourceFiles: 0,
    targetFiles: 0,
  };
  const keyOf = (name: string) => {
    const same = name.normalize("NFC");
    return target.ignoreCase ? same.toLowerCase() : same;
  };
  const skip = (path: string, reason: SkipReason) =>
    out.skipped.push({ path, reason });

  /** Extra on the target. True when all of it may go. */
  const extra = (node: Node): SyncRemove | null => {
    const { entry, children } = node;
    const reason = leftAlone(entry);
    if (reason) {
      skip(entry.path, reason);
      return null;
    }
    if (entry.type === "file") {
      out.targetFiles++;
      return { path: entry.path, folder: false, files: 1, size: entry.size };
    }
    const inside = children.map(extra);
    const going = inside.filter((item) => item !== null);
    if (going.length < inside.length) {
      out.extras.push(...going);
      return null;
    }
    return {
      path: entry.path,
      folder: true,
      files: going.reduce((n, item) => n + item.files, 0),
      size: going.reduce((n, item) => n + item.size, 0),
    };
  };

  const countFiles = (node: Node): number =>
    node.entry.type === "file"
      ? 1
      : node.children.reduce((n, child) => n + countFiles(child), 0);

  const level = (from: Node[], to: Node[], into: string) => {
    const wanted = new Map<string, Node[]>();
    for (const node of from) {
      const key = keyOf(node.name);
      const same = wanted.get(key);
      if (same) same.push(node);
      else wanted.set(key, [node]);
    }
    const there = new Map<string, Node[]>();
    for (const node of to) {
      const key = keyOf(node.name);
      const same = there.get(key);
      if (same) same.push(node);
      else there.set(key, [node]);
    }

    for (const [key, nodes] of wanted) {
      const targets = there.get(key) ?? [];
      there.delete(key);
      const keepTargets = () => {
        for (const node of targets) out.targetFiles += countFiles(node);
      };
      const usable = nodes.filter((node) => !node.entry.ignored);
      if (nodes.length > 1 && usable.length > 1) {
        for (const node of nodes) skip(node.entry.path, "sameName");
        keepTargets();
        continue;
      }
      const node = usable[0] ?? nodes[0];
      const { entry } = node;
      const reason = leftAlone(entry);
      if (reason) {
        skip(entry.path, reason);
        keepTargets();
        continue;
      }
      if (entry.type === "file") out.sourceFiles++;
      // Two spellings on the target: the exact one, and the other stays.
      const match =
        targets.find((item) => item.name === node.name) ?? targets[0];
      for (const other of targets) {
        if (other === match) continue;
        skip(other.entry.path, "sameName");
        out.targetFiles += countFiles(other);
      }
      if (!match) {
        if (!fitsTarget(node.name, target.windows)) {
          skip(entry.path, "badName");
          continue;
        }
        const path = into ? `${into}/${node.name}` : node.name;
        if (entry.type === "file") {
          out.created.push({
            from: entry.path,
            to: path,
            size: entry.size,
            modified: entry.modified,
            replace: false,
          });
        } else {
          out.folders.push(path);
          level(node.children, [], path);
        }
        continue;
      }
      const theirs = leftAlone(match.entry);
      if (theirs) {
        skip(entry.path, theirs);
        continue;
      }
      if (match.entry.type !== entry.type) {
        skip(entry.path, "typeClash");
        keepTargets();
        continue;
      }
      if (entry.type === "file") {
        out.targetFiles++;
        out.pairs.push({ source: entry, target: match.entry });
      } else level(node.children, match.children, match.entry.path);
    }

    for (const nodes of there.values()) {
      for (const node of nodes) {
        const item = extra(node);
        if (item) out.extras.push(item);
      }
    }
  };
  level(toNodes(source), toNodes(target), "");
  return out;
}

/** The files only a hash can tell apart: on both sides with one size. */
export function pairsToHash(source: SyncTree, target: SyncTree): Pair[] {
  return walk(source, target).pairs.filter(
    (pair) => pair.source.size === pair.target.size,
  );
}

/** Without hashes files are compared by size and time. */
export function planSync(
  source: SyncTree,
  target: SyncTree,
  hashes?: Hashes,
): SyncPlan {
  const { created, pairs, ...walked } = walk(source, target);
  const shiftMs = hashes ? 0 : clockShift(pairs);
  const changed: SyncCopy[] = [];
  let same = 0;
  for (const { source: a, target: b } of pairs) {
    const apart = b.modified - a.modified;
    const later = apart - shiftMs;
    let equal = a.size === b.size;
    if (equal && hashes) {
      const left = hashes.source.get(a.path);
      const right = hashes.target.get(b.path);
      if (!left || !right) {
        walked.skipped.push({ path: a.path, reason: "unread" });
        continue;
      }
      equal = left === right;
    } else if (equal) {
      // Files copied by an earlier sync have the right time already.
      equal =
        Math.abs(later) <= TIME_STEP_MS || Math.abs(apart) <= TIME_STEP_MS;
    }
    if (equal) {
      same++;
      continue;
    }
    changed.push({
      from: a.path,
      to: b.path,
      size: a.size,
      modified: a.modified,
      replace: true,
      ...(later > TIME_STEP_MS ? { targetNewer: true } : {}),
    });
  }
  const byPath = (x: { path: string }, y: { path: string }) =>
    x.path < y.path ? -1 : x.path > y.path ? 1 : 0;
  return {
    ...walked,
    extras: walked.extras.sort(byPath),
    skipped: walked.skipped.sort(byPath),
    copies: [...created, ...changed].sort((x, y) =>
      x.to < y.to ? -1 : x.to > y.to ? 1 : 0,
    ),
    same,
    shiftMs,
  };
}

/** Files that would be deleted, and folders with nothing in them. */
export const deleteCount = (plan: SyncPlan): number =>
  plan.extras.reduce((n, item) => n + Math.max(1, item.files), 0);

export const copyBytes = (plan: SyncPlan): number =>
  plan.copies.reduce((n, item) => n + item.size, 0);

/**
 * Why deleting needs a second look: nothing in the source, like a disk that is
 * not mounted, or most of the target would go.
 */
export function deleteWarning(plan: SyncPlan): "empty" | "most" | null {
  if (plan.extras.length === 0) return null;
  if (plan.sourceFiles === 0) return "empty";
  const files = plan.extras.reduce((n, item) => n + item.files, 0);
  return files * 2 > plan.targetFiles ? "most" : null;
}

/** Whether two plans do the same things. */
export function samePlan(a: SyncPlan, b: SyncPlan): boolean {
  const actions = ({ folders, copies, extras }: SyncPlan) =>
    JSON.stringify([
      [...folders].sort(),
      copies.map((c) => [c.from, c.to, c.size, c.modified, c.replace]),
      extras.map((e) => [e.path, e.files, e.size]),
    ]);
  return actions(a) === actions(b);
}
