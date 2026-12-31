import { kit } from "@/components/kit-looks";
import type { ServerMetrics } from "../../../types/host-metrics/metrics.js";

export type Proc = NonNullable<
  NonNullable<ServerMetrics["processes"]>["top"]
>[number];
export type ProcColumn = "pid" | "user" | "state" | "cpu" | "mem" | "command";
/** A column and a direction; a bare column sorts like htop (numbers high first). */
export type ProcSort =
  ProcColumn | { column: ProcColumn; direction: "asc" | "desc" };
export interface ProcRow {
  proc: Proc;
  depth: number;
}

const value = (p: Proc, by: ProcColumn): number | string => {
  switch (by) {
    case "pid":
      return Number(p.pid) || 0;
    case "cpu":
      return Number(p.cpu) || 0;
    case "mem":
      return Number(p.mem) || 0;
    case "user":
      return p.user ?? "";
    case "state":
      return p.state ?? "";
    case "command":
      return p.command;
  }
};

function comparer(sort: ProcSort): (a: Proc, b: Proc) => number {
  const { column, direction } =
    typeof sort === "string"
      ? {
          column: sort,
          direction: sort === "pid" ? ("asc" as const) : ("desc" as const),
        }
      : sort;
  const sign = direction === "asc" ? 1 : -1;
  return (a, b) => {
    const x = value(a, column);
    const y = value(b, column);
    const order =
      typeof x === "number" && typeof y === "number"
        ? x - y
        : String(x).localeCompare(String(y), undefined, { numeric: true });
    return order * sign || Number(a.pid) - Number(b.pid);
  };
}

/** Filters by name or pid, then sorts; tree mode nests children under their parent like htop's F5. */
export function viewProcesses(
  all: Proc[],
  by: ProcSort,
  filter: string,
  tree: boolean,
): ProcRow[] {
  const q = filter.trim().toLowerCase();
  const sorted = [...all].sort(comparer(by));
  if (!tree) {
    return sorted
      .filter((p) => !q || p.command.toLowerCase().includes(q) || p.pid === q)
      .map((proc) => ({ proc, depth: 0 }));
  }
  const pids = new Set(all.map((p) => p.pid));
  const kids = new Map<string, Proc[]>();
  for (const p of sorted) {
    // A parent outside the list (only the top 60 are sent) makes this a root.
    const parent = p.ppid && pids.has(p.ppid) && p.ppid !== p.pid ? p.ppid : "";
    kids.set(parent, [...(kids.get(parent) ?? []), p]);
  }
  const out: ProcRow[] = [];
  const seen = new Set<string>();
  const walk = (parent: string, depth: number) => {
    for (const proc of kids.get(parent) ?? []) {
      if (seen.has(proc.pid)) continue;
      seen.add(proc.pid);
      out.push({ proc, depth });
      walk(proc.pid, depth + 1);
    }
  };
  walk("", 0);
  // A parent loop (pid reuse between two samples) leaves no root; show those flat.
  for (const p of sorted) {
    if (seen.has(p.pid)) continue;
    seen.add(p.pid);
    out.push({ proc: p, depth: 0 });
    walk(p.pid, 1);
  }
  // Filtering a tree keeps the matches only, so the indent still shows the nesting.
  return q
    ? out.filter(
        ({ proc }) => proc.command.toLowerCase().includes(q) || proc.pid === q,
      )
    : out;
}

/** The figures under a usage number, leaving out the ones with no value. */
export function presentStats(
  stats: Array<{ caption: string; value: string | null | undefined }>,
): Array<{ caption: string; value: string }> {
  return stats.filter(
    (stat): stat is { caption: string; value: string } => !!stat.value,
  );
}

/** Bar colour by load, like htop's meters. */
export const loadColor = (pct: number | null) =>
  pct == null || pct < 50
    ? kit.accentFill
    : pct < 80
      ? kit.warnFill
      : kit.errorFill;

/** Same thresholds as loadColor, as a text colour for the gauge arc. */
export const loadTextColor = (pct: number | null) =>
  pct == null || pct < 50 ? "text-link" : pct < 80 ? "text-warn" : "text-error";
