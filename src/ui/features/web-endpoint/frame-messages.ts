/**
 * What the frame of a page through Termix may do. Without allow-same-origin
 * the page never runs as Termix, though it comes from Termix's address. The
 * server sends the same list with every answer.
 */
export const PAGE_SANDBOX =
  "allow-scripts allow-forms allow-pointer-lock allow-downloads allow-modals";

/** A page the browser gets from the host itself. */
export const DIRECT_SANDBOX = "allow-scripts allow-forms";

export type PageProblem =
  "expired" | "unreachable" | "elsewhere" | "login" | "login-kind";

export type PageMessage =
  | { type: "ready" | "path"; path: string }
  | { type: "open"; url: string }
  | { type: "blocked" }
  | { type: "problem"; problem: PageProblem; url?: string };

const PROBLEMS = new Set<unknown>([
  "expired",
  "unreachable",
  "elsewhere",
  "login",
  "login-kind",
]);

function webUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reads what the page's frame says. The page wrote it, so it only ever moves
 * the page itself or names an address the person can open. Null for anything
 * else.
 */
export function readPageMessage(
  event: Pick<MessageEvent, "data" | "origin" | "source">,
  frame: Window | null | undefined,
): PageMessage | null {
  if (!frame || event.source !== frame) return null;
  // A sandboxed page has no origin. Any other means it left the sandbox.
  if (event.origin !== "null") return null;
  const data = event.data as Record<string, unknown> | null;
  if (!data || typeof data !== "object") return null;
  const { termixPage: type, path } = data;
  if (type === "ready" || type === "path") {
    return typeof path === "string" &&
      path.startsWith("/") &&
      path.length < 4096
      ? { type, path }
      : null;
  }
  if (type === "open") {
    const url = webUrl(data.url);
    return url ? { type, url } : null;
  }
  if (type === "blocked") return { type };
  if (type === "problem" && PROBLEMS.has(data.problem)) {
    return {
      type,
      problem: data.problem as PageProblem,
      url: webUrl(data.url),
    };
  }
  return null;
}

/** The paths a page went through, for the tab's own back button. */
export function walked(trail: readonly string[], path: string): string[] {
  if (trail.at(-1) === path) return [...trail];
  // The page went back by itself.
  if (trail.at(-2) === path) return trail.slice(0, -1);
  return [...trail, path].slice(-100);
}
