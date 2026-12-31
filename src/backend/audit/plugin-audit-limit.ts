/**
 * The audit log keeps a fixed number of rows, so one busy community plugin
 * must not push everyone else's lines out of it. Past its share a plugin still
 * gets the first line of each kind of work, and one line says what is missing.
 */

const WINDOW_MS = 10 * 60 * 1000;
const LINES_PER_WINDOW = 600;
/** Kinds of work that still get a first line once the share is used up. */
const KINDS_PER_WINDOW = 50;

interface Share {
  start: number;
  lines: number;
  kinds: Set<string>;
}

const shares = new Map<string, Share>();

/** Called for each community plugin; built-in features have no limit. */
export function limitPluginAudit(pluginId: string): void {
  if (!shares.has(pluginId)) {
    shares.set(pluginId, { start: 0, lines: 0, kinds: new Set() });
  }
}

/** Whether to write the line, leave it out, or say that lines are left out. */
export function takePluginAuditLine(
  pluginId: string,
  action: string,
  success: boolean,
): "write" | "skip" | "note" {
  const share = shares.get(pluginId);
  if (!share) return "write";
  const now = Date.now();
  if (now - share.start >= WINDOW_MS) {
    share.start = now;
    share.lines = 0;
    share.kinds.clear();
  }
  const kind = `${success ? "+" : "-"}${action.slice(0, 200)}`;
  const isNew = !share.kinds.has(kind) && share.kinds.size < KINDS_PER_WINDOW;
  if (isNew) share.kinds.add(kind);
  share.lines++;
  if (share.lines <= LINES_PER_WINDOW || isNew) return "write";
  return share.lines === LINES_PER_WINDOW + 1 ? "note" : "skip";
}

export function resetPluginAuditLimitForTests(): void {
  shares.clear();
}
