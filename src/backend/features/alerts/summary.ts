/** One message standing in for many alerts, grouped by host. */

import {
  severityRank,
  type AlertItem,
  type Severity,
} from "../../../types/alerts/types.js";
import { fitText } from "./channels/values.js";

const MAX_BODY = 4000;
const MAX_LINES_PER_HOST = 10;

export type SummaryKind = "quiet" | "daily" | "weekly";

const HEADINGS: Record<SummaryKind, string> = {
  quiet: "During quiet hours",
  daily: "Daily summary",
  weekly: "Weekly summary",
};

function hostOf(item: AlertItem): string {
  const name = item.context?.hostName ?? item.context?.sourceName;
  return typeof name === "string" && name ? name : "Other";
}

function count(n: number, one: string): string {
  return `${n} ${one}${n === 1 ? "" : "s"}`;
}

/**
 * `items` are what came in since the last one, `open` the problems nobody has
 * seen end, whenever they started.
 */
export function formatSummary(
  kind: SummaryKind,
  items: AlertItem[],
  open: AlertItem[] = [],
): { title: string; body: string; severity: Severity } {
  const openIds = new Set(open.map((item) => item.id));
  const hosts = new Map<
    string,
    { count: number; open: number; lines: Map<string, number> }
  >();
  const add = (item: AlertItem, isNew: boolean) => {
    const name = hostOf(item);
    const host = hosts.get(name) ?? { count: 0, open: 0, lines: new Map() };
    hosts.set(name, host);
    const stillOpen = openIds.has(item.id);
    if (isNew) host.count++;
    if (stillOpen) host.open++;
    const line = `${item.title}${stillOpen ? " (still open)" : ""}`;
    host.lines.set(line, (host.lines.get(line) ?? 0) + 1);
  };
  const listed = new Set(items.map((item) => item.id));
  for (const item of items) add(item, true);
  for (const item of open) if (!listed.has(item.id)) add(item, false);

  const parts: string[] = [];
  for (const [name, host] of [...hosts].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    const counts = [
      host.count ? count(host.count, "alert") : "",
      host.open ? `${host.open} still open` : "",
    ].filter(Boolean);
    const lines = [...host.lines].map(
      ([line, times]) => `- ${line}${times > 1 ? ` x${times}` : ""}`,
    );
    const more = lines.length - MAX_LINES_PER_HOST;
    if (more > 0) lines.splice(MAX_LINES_PER_HOST, more, `- ${more} more`);
    parts.push(`${name}: ${counts.join(", ")}\n${lines.join("\n")}`);
  }

  const head = [
    items.length ? count(items.length, "alert") : "nothing new",
    open.length ? `${open.length} still open` : "",
  ]
    .filter(Boolean)
    .join(", ");
  const body = parts.join("\n\n") || "Nothing to report.";
  const severity = [...items, ...open].reduce<Severity>(
    (worst, item) =>
      severityRank(item.severity) > severityRank(worst) ? item.severity : worst,
    "info",
  );
  return {
    title: `${HEADINGS[kind]}: ${head}`,
    body: fitText(body, MAX_BODY),
    severity,
  };
}
