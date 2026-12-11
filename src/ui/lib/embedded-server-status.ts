import { isElectron } from "@/lib/electron";

export type EmbeddedServerFailureReason =
  "port-in-use" | "old-database" | "native-module" | "crashed";

export interface EmbeddedServerFailure {
  reason: EmbeddedServerFailureReason;
  port: number | null;
  /** The last lines the local server wrote, secrets taken out. */
  lines: string[];
}

type EmbeddedServerStatusWindow = Window &
  typeof globalThis & {
    electronAPI?: {
      getEmbeddedServerStatus?: () => Promise<{
        running?: boolean;
        pluginsListed?: boolean | null;
        failure?: {
          reason?: string;
          port?: number | null;
          lines?: unknown;
        } | null;
      }>;
      openLogFolder?: () => Promise<unknown>;
    };
  };

/**
 * Asks the Electron main process whether the embedded backend has failed for
 * good.
 *
 * Returns null in every case where waiting is still the right thing to do:
 * outside Electron, while the backend is only slow to boot, and on a desktop
 * build old enough not to expose the channel at all. A non-null result means
 * the backend process is gone and no amount of retrying will bring it back.
 */
export async function getEmbeddedServerFailure(): Promise<EmbeddedServerFailure | null> {
  if (!isElectron()) return null;

  const getStatus = (window as EmbeddedServerStatusWindow).electronAPI
    ?.getEmbeddedServerStatus;
  if (typeof getStatus !== "function") return null;

  try {
    const status = await getStatus();
    const failure = status?.failure;
    if (!failure) return null;

    // An unrecognized reason from a newer/older main process still means the
    // backend is down, which is the part the caller acts on -- so it is
    // reported as the generic crash rather than dropped.
    const lines = Array.isArray(failure.lines)
      ? failure.lines.filter((line): line is string => typeof line === "string")
      : [];
    if (failure.reason === "port-in-use") {
      return { reason: "port-in-use", port: failure.port ?? null, lines };
    }
    if (failure.reason === "old-database") {
      return { reason: "old-database", port: null, lines };
    }
    if (failure.reason === "native-module") {
      return { reason: "native-module", port: null, lines };
    }
    return { reason: "crashed", port: null, lines };
  } catch {
    // No status channel, or the main process is tearing down. Neither is
    // evidence that the backend failed, so keep waiting.
    return null;
  }
}

/** Longest the loading screen waits for the local server to find its plugins. */
export const PLUGINS_LISTED_WAIT_MS = 60_000;
const PLUGINS_LISTED_POLL_MS = 250;

/**
 * Where the local server is with its plugins: "listed" once it has found
 * them (or nothing is known to wait for), "pending" while it is still
 * looking, "failed" when the server is gone for good.
 */
export type EmbeddedPluginsState = "listed" | "pending" | "failed";

/**
 * In the desktop app, resolves once the local server has found the plugins
 * on disk. The window opens before that, and a plugin list or look read
 * earlier has none of them, so the shell would draw its layout as missing.
 *
 * "listed" at once outside the desktop app, in dev (the main process reports
 * no value), on a main process too old to report it, or when the status call
 * fails before the server ever reported the plugins as pending. Once they
 * were reported pending (in this wait, or before it with `seenPending`), a
 * failed call is retried instead. "failed" when the server exited for good.
 * "pending" when the plugins are still not listed after maxWaitMs, which
 * also bounds a status call that never answers.
 */
export async function waitForEmbeddedPlugins(
  maxWaitMs = PLUGINS_LISTED_WAIT_MS,
  seenPending = false,
): Promise<EmbeddedPluginsState> {
  if (!isElectron()) return "listed";
  const getStatus = (window as EmbeddedServerStatusWindow).electronAPI
    ?.getEmbeddedServerStatus;
  if (typeof getStatus !== "function") return "listed";

  // One timer for the whole wait, so a status call that never answers
  // cannot hold the loading screen past it.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<"pending">((resolve) => {
    timer = setTimeout(() => resolve("pending"), maxWaitMs);
  });
  let pendingSeen = seenPending;
  try {
    for (;;) {
      const state = await Promise.race([
        Promise.resolve()
          .then(() => getStatus())
          .then(
            (status): EmbeddedPluginsState | null => {
              if (status?.failure) return "failed";
              if (status?.pluginsListed !== false) return "listed";
              pendingSeen = true;
              return null;
            },
            (): EmbeddedPluginsState | null => (pendingSeen ? null : "listed"),
          ),
        expired,
      ]);
      if (state) return state;
      const next = await Promise.race([
        new Promise<null>((resolve) =>
          setTimeout(() => resolve(null), PLUGINS_LISTED_POLL_MS),
        ),
        expired,
      ]);
      if (next) return next;
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Opens the folder with the desktop app's log. False when it can't. */
export function canOpenLogFolder(): boolean {
  return (
    typeof (window as EmbeddedServerStatusWindow).electronAPI?.openLogFolder ===
    "function"
  );
}

export async function openLogFolder(): Promise<void> {
  await (window as EmbeddedServerStatusWindow).electronAPI?.openLogFolder?.();
}
