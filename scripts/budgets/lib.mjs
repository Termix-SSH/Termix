// Shared bits of the budget scripts: argument parsing, request counting and
// the limit check. Kept free of Playwright so tests can load it.

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const item = argv[i];
    if (!item.startsWith("--")) continue;
    const name = item.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[name] = true;
    else {
      out[name] = next;
      i++;
    }
  }
  return out;
}

/** Path of a request URL with ids folded, so /hosts/12 and /hosts/13 count once. */
export function requestKey(method, url) {
  let path;
  try {
    path = new URL(url).pathname;
  } catch {
    path = String(url);
  }
  path = path.replace(/\/\d+(?=\/|$)/g, "/:id");
  return `${method.toUpperCase()} ${path}`;
}

export function countRequests(entries) {
  const counts = new Map();
  for (const { method, url } of entries) {
    const key = requestKey(method, url);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([key, count]) => ({ key, count }));
}

/** Sum of resident memory over the backend's processes, from /plugins/processes. */
export function backendRssMb(processes) {
  if (!processes || typeof processes !== "object") return null;
  const core = Number(processes.core?.rssMb);
  if (!Number.isFinite(core)) return null;
  let total = core;
  for (const entry of processes.plugins ?? []) {
    const rss = Number(entry?.rssMb);
    if (Number.isFinite(rss)) total += rss;
  }
  return Math.round(total);
}

/**
 * Setup buttons the budget run presses, in order. Skipping comes first; the
 * plugin choice step has only Next, which keeps the recommended plugins.
 */
export const SETUP_BUTTONS = [/^(Skip setup|Not now|Done)$/, /^Next$/];

export const BUDGET_FIELDS = [
  "idleRssMb",
  "inUseRssMb",
  "idleWorkingSetMb",
  "inUseWorkingSetMb",
  "imageMb",
  "freshStartMs",
  "startMs",
  "framesAfterLogin",
  "jsHeapMb",
  "backendRssMb",
  "timeToDashboardMs",
  "firstLoadJsKb",
  "allHostsMs",
];

/** Every measured value over its limit, or a missing value that has one. */
export function overBudget(result, budgets) {
  const failures = [];
  for (const field of BUDGET_FIELDS) {
    const limit = budgets?.[field];
    if (typeof limit !== "number") continue;
    const value = result?.[field];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      failures.push({ field, value: null, limit });
    } else if (value > limit) {
      failures.push({ field, value, limit });
    }
  }
  return failures;
}

/** The newest dev-X.Y.Z branch name, or null. */
export function newestDevBranch(heads) {
  const versions = heads
    .map((ref) => /refs\/heads\/dev-(\d+)\.(\d+)\.(\d+)$/.exec(ref))
    .filter(Boolean)
    .map((m) => ({
      name: `dev-${m[1]}.${m[2]}.${m[3]}`,
      parts: m.slice(1, 4).map(Number),
    }))
    .sort((a, b) => {
      for (let i = 0; i < 3; i++) {
        if (a.parts[i] !== b.parts[i]) return b.parts[i] - a.parts[i];
      }
      return 0;
    });
  return versions[0]?.name ?? null;
}

/**
 * The lowest of several memory reads spread over a window. Plugins with tick
 * loops wake for a while every few minutes, so one read can land on a wake.
 */
export async function lowestSample(read, { windowMs, everyMs, sleep }) {
  let lowest = null;
  const reads = Math.max(1, Math.floor(windowMs / everyMs) + 1);
  for (let i = 0; i < reads; i++) {
    if (i > 0) await sleep(everyMs);
    const value = read();
    if (Number.isFinite(value) && (lowest === null || value < lowest)) {
      lowest = value;
    }
  }
  return lowest;
}

/** The value that this share of the others is at or under. */
export function percentile(values, share) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.max(0, Math.ceil((share / 100) * sorted.length) - 1)];
}

export const median = (values) => percentile(values, 50);

/** Every limit the result is over, or has no number for. */
export function limitFailures(result, limits) {
  return Object.entries(limits)
    .filter(([field, limit]) => !(result[field] <= limit))
    .map(
      ([field, limit]) =>
        `${field} is ${result[field] ?? "missing"}, the limit is ${limit}`,
    );
}

/** The numbers next to their limits, for the log and the CI summary. */
export function limitTable(title, result, limits) {
  const rows = Object.entries(limits).map(
    ([field, limit]) =>
      `| ${field} | ${result[field] ?? "missing"} | ${limit} | ${result[field] <= limit ? "ok" : "over"} |`,
  );
  return [
    `## ${title}`,
    "",
    "| Measure | Value | Budget | |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}
