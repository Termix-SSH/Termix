import React from "react";
import { useHost, useHostStatus } from "@/app-api";
import { readHostMetricsSettings } from "../../../../types/host-metrics/stats-widgets.js";
import type { MetricsHostConfig } from "../host-config";

/**
 * The tab's host as it is now, with its metrics settings and whether core's
 * status check says it answers.
 */
export function useTabHost(
  hostConfig: MetricsHostConfig | undefined,
  /** The tab now shows another host. */
  onOtherHost: () => void,
) {
  const [host, setHost] = React.useState(hostConfig);
  const [serverStatus, setServerStatus] = React.useState<"online" | "offline">(
    "offline",
  );

  React.useEffect(() => {
    if (hostConfig?.id !== host?.id) {
      setServerStatus("offline");
      onOtherHost();
    }
    setHost(hostConfig);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only another host resets the view
  }, [hostConfig?.id]);

  // The shell keeps the host list current, including plugin settings.
  const latestHost = useHost(hostConfig?.id);
  React.useEffect(() => {
    if (latestHost) {
      setHost({
        ...(latestHost as unknown as MetricsHostConfig),
        id: Number(latestHost.id),
      });
    }
  }, [latestHost]);

  const settings = React.useMemo(() => {
    const read = readHostMetricsSettings(
      host?.pluginSettings?.["host-metrics"],
    );
    return { ...read, metricsInterval: read.metricsInterval ?? 30 };
  }, [host?.pluginSettings]);

  const hostId = host?.id ?? null;
  // Core's status check, the same one behind the host list's dot.
  const polledStatus = useHostStatus(hostId ?? undefined)?.status;
  const statusCheckEnabled = host?.statusCheckEnabled !== false;
  React.useEffect(() => {
    if (!statusCheckEnabled) {
      setServerStatus("offline");
      return;
    }
    if (polledStatus) {
      setServerStatus(polledStatus === "online" ? "online" : "offline");
    }
  }, [polledStatus, statusCheckEnabled]);

  return { host, hostId, settings, serverStatus, setServerStatus };
}
