import React from "react";
import { useSettings } from "@/app-api";
import type { ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import type { MetricCardHistories } from "../cards";
import { appendGpuHistories } from "../cards/gpu-history";
import { emptyHistories, pushLive } from "../live-history";
import { liveIntervalMs, mergeLive, useLiveMetrics } from "../live-metrics";

const HISTORY_LEN = 30;
/** How long a live GPU reading keeps the slow poll out of the GPU sparklines. */
const LIVE_GPU_FRESH_MS = 10_000;

interface ReadingOptions {
  hostId: number | null;
  isVisible: boolean;
  isPageVisible: boolean;
  online: boolean;
}

/** The samples the tab shows: polls, the live stream and their sparklines. */
export function useMetricsReadings({
  hostId,
  isVisible,
  isPageVisible,
  online,
}: ReadingOptions) {
  const [metrics, setMetrics] = React.useState<ServerMetrics | null>(null);
  const [histories, setHistories] =
    React.useState<MetricCardHistories>(emptyHistories);
  const platform = metrics?.system?.platform;

  const live = useLiveMetrics(
    hostId,
    // The live readings come from /proc, so other systems only have the poll.
    isVisible &&
      isPageVisible &&
      online &&
      !!metrics &&
      !["windows", "darwin", "freebsd"].includes(platform ?? ""),
    liveIntervalMs(useSettings("user").values.liveInterval),
  );
  const liveMetrics = React.useMemo(
    () => mergeLive(metrics, live),
    [metrics, live],
  );
  // The live charts follow every reading, live ones included.
  React.useEffect(() => {
    if (liveMetrics) setHistories((prev) => pushLive(prev, liveMetrics));
  }, [liveMetrics]);
  // GPU sparklines follow the live stream once it carries GPU readings, one
  // point per reading, and the slow poll stops adding to them meanwhile.
  const liveGpuAtRef = React.useRef(0);
  const liveGpu = live?.gpu?.gpus.length ? live.gpu : null;
  const liveGpuAt = liveGpu ? (live?.gpuAt ?? 0) : 0;
  React.useEffect(() => {
    if (!liveGpu || !liveGpuAt) return;
    liveGpuAtRef.current = Date.now();
    setHistories((prev) => ({
      ...prev,
      gpu: appendGpuHistories(prev.gpu, liveGpu.gpus, HISTORY_LEN),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one history point per GPU sample
  }, [liveGpuAt]);

  const pushHistory = React.useCallback((data: ServerMetrics) => {
    // CPU, memory and disk follow the live readings, see pushLive.
    setHistories((prev) => ({
      ...prev,
      gpu:
        Date.now() - liveGpuAtRef.current < LIVE_GPU_FRESH_MS
          ? prev.gpu
          : appendGpuHistories(prev.gpu, data.gpu?.gpus, HISTORY_LEN),
    }));
  }, []);

  const show = React.useCallback(
    (data: ServerMetrics) => {
      setMetrics(data);
      pushHistory(data);
    },
    [pushHistory],
  );

  // Polls that land while the tab is hidden wait here until it shows again: a
  // hidden tab does not redraw, every card render shares a thread with the tab
  // in front.
  const visibleRef = React.useRef(isVisible);
  const heldRef = React.useRef<ServerMetrics[]>([]);
  React.useEffect(() => {
    visibleRef.current = isVisible;
    if (!isVisible || heldRef.current.length === 0) return;
    const held = heldRef.current;
    heldRef.current = [];
    setMetrics(held[held.length - 1]);
    held.forEach((data) => pushHistory(data));
  }, [isVisible, pushHistory]);

  const receive = React.useCallback(
    (data: ServerMetrics) => {
      if (visibleRef.current) show(data);
      else heldRef.current = [...heldRef.current, data].slice(-HISTORY_LEN);
    },
    [show],
  );

  const clear = React.useCallback(() => {
    setMetrics(null);
    setHistories(emptyHistories());
  }, []);

  return {
    metrics,
    liveMetrics,
    histories,
    platform,
    setMetrics,
    show,
    receive,
    clear,
  };
}
