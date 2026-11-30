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
