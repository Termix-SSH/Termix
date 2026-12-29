import { useMemo, useSyncExternalStore } from "react";
import { useSettings } from "@/app-api";
import { jobsStore } from "@/jobs";
import { filesSessionId } from "./host-settings";
import type { SSHHost } from "./host-types";

export interface ThumbnailSource {
  sessionId: string;
  hostKey: string;
  /** Keep what is shown, but read nothing. */
  paused: boolean;
}

function subscribeToPageVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/** A running upload, download or copy goes first. */
function transferRunning(): boolean {
  return jobsStore()
    .list()
    .some((job) => job.kind.startsWith("file-") && job.state === "running");
}

/** What the grid needs for thumbnails; undefined when the setting is off. */
export function useThumbnails({
  sessionId,
  host,
  protocol,
  isVisible,
  isLoading,
}: {
  sessionId: string | null;
  host: SSHHost | null;
  protocol: string | null | undefined;
  isVisible: boolean;
  isLoading: boolean;
}): ThumbnailSource | undefined {
  const { values, loaded } = useSettings("user");
  const enabled = loaded && values.showThumbnails === true;
  const pageHidden = useSyncExternalStore(
    subscribeToPageVisibility,
    () => document.visibilityState === "hidden",
  );
  const transferring = useSyncExternalStore(
    jobsStore().subscribe,
    transferRunning,
  );
  // Each protocol of a host can show other files under the same path.
  const hostKey = host ? `${filesSessionId(host)}:${protocol}` : undefined;
  const paused = !isVisible || isLoading || pageHidden || transferring;
  return useMemo(
    () =>
      enabled && sessionId && hostKey
        ? { sessionId, hostKey, paused }
        : undefined,
    [enabled, sessionId, hostKey, paused],
  );
}
