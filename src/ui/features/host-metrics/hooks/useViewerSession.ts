import React from "react";
import type { ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { useHostMetricsApi } from "../host-metrics-api";

/** About how long the host takes to answer for a card that was just added. */
const NEW_CARD_READ_MS = 3000;
const HEARTBEAT_MS = 30_000;

interface ViewerOptions {
  hostId: number | null;
  /** The ids of the shown cards, comma separated. */
  needsKey: string;
  visible: boolean;
  onData: (data: ServerMetrics) => void;
}

/** Keeps this tab registered as a viewer, and tells the server what it shows. */
export function useViewerSession({
  hostId,
  needsKey,
  visible,
  onData,
}: ViewerOptions) {
  const metricsApi = useHostMetricsApi();
  const [viewerSessionId, setViewerSessionId] = React.useState<string | null>(
    null,
  );
  const needsRef = React.useRef<string[]>([]);
  needsRef.current = needsKey ? needsKey.split(",") : [];

  React.useEffect(() => {
    if (!viewerSessionId || !visible || !hostId) return;
    const interval = setInterval(() => {
      void (async () => {
        if (await metricsApi.heartbeat(viewerSessionId, needsRef.current))
          return;
        // The server drops viewers of a computer that slept.
        const again = await metricsApi.registerViewer(hostId, needsRef.current);
        if (again.viewerSessionId) setViewerSessionId(again.viewerSessionId);
      })().catch(() => {});
    }, HEARTBEAT_MS);
    return () => clearInterval(interval);
  }, [viewerSessionId, visible, hostId, metricsApi]);

  // A card was added: ask the host for it now, not at the next poll.
  const sentNeedsRef = React.useRef(needsKey);
  React.useEffect(() => {
    if (!viewerSessionId || !hostId || sentNeedsRef.current === needsKey)
      return;
    sentNeedsRef.current = needsKey;
    metricsApi.heartbeat(viewerSessionId, needsRef.current).catch(() => {});
    const timer = setTimeout(() => {
      metricsApi
        .getMetrics(hostId)
        .then((data) => {
          if (data) onData(data);
        })
        .catch(() => {});
    }, NEW_CARD_READ_MS);
    return () => clearTimeout(timer);
  }, [viewerSessionId, hostId, needsKey, metricsApi, onData]);

  const markNeedsSent = React.useCallback(() => {
    sentNeedsRef.current = needsRef.current.join(",");
  }, []);

  return { viewerSessionId, setViewerSessionId, needsRef, markNeedsSent };
}
