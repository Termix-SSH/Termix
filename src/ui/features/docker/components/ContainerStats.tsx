import React from "react";
import { useTranslation } from "@/app-api";
import { EmptyState } from "@/components/empty-state";
import { Card } from "@/components/card";
import { Facts } from "@/components/facts";
import { ErrorLine } from "@/components/form-row";
import {
  ContainerIcon,
  DatabaseIcon,
  GlobeIcon,
  PulseIcon,
} from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { Meter } from "@/components/meter";
import { useAdaptivePolling } from "@/hooks/use-adaptive-polling";
import { getErrorMessage } from "@/lib/error-message";
import { useDockerApi } from "../docker-api";
import type { DockerStats } from "../types";

/** Live CPU, memory, network and disk numbers of one running container. */
export function ContainerStats({
  sessionId,
  containerId,
  containerName,
  containerState,
}: {
  sessionId: string;
  containerId: string;
  containerName: string;
  containerState: string;
}): React.ReactElement {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const [stats, setStats] = React.useState<DockerStats | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const running = containerState === "running";

  useAdaptivePolling(
    async () => {
      try {
        const data = await docker.stats(sessionId, containerId);
        setError(null);
        let changed = true;
        setStats((previous) => {
          changed =
            !previous ||
            Math.abs(parseFloat(data.cpu) - parseFloat(previous.cpu)) >= 1.5 ||
            Math.abs(
              parseFloat(data.memoryPercent) -
                parseFloat(previous.memoryPercent),
            ) >= 1 ||
            data.pids !== previous.pids;
          return data;
        });
        return changed;
      } catch (err) {
        setError(getErrorMessage(err, t("docker.failedToFetchStats")));
        return false;
      }
    },
    {
      minIntervalMs: 2_000,
      maxIntervalMs: 12_000,
      stablePollsPerStep: 2,
      maxRequestDutyCycle: 0.2,
    },
    running,
  );

  if (!running) {
    return (
      <EmptyState
        icon={PulseIcon}
        title={t("docker.containerNotRunning")}
        hint={t("docker.startContainerToViewStats")}
      />
    );
  }
  if (!stats) {
    return error ? (
      <div className="p-3">
        <ErrorLine>{error}</ErrorLine>
      </div>
    ) : (
      <LoadingState label={t("docker.loadingStats")} />
    );
  }

  return (
    <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto p-3">
      {error && <ErrorLine>{error}</ErrorLine>}
      <div className="grid gap-3 md:grid-cols-2">
        <Card title={t("docker.usage")} icon={<PulseIcon />} scroll={false}>
          <div className="flex flex-col gap-3">
            <Meter
              fill="accent"
              label={t("docker.cpuUsage")}
              percent={parseFloat(stats.cpu) || 0}
              value={stats.cpu}
            />
            <Meter
              fill="accent"
              label={t("docker.memoryUsage")}
              percent={parseFloat(stats.memoryPercent) || 0}
              value={`${stats.memoryUsed} / ${stats.memoryLimit}`}
            />
          </div>
        </Card>
        <Card
          title={t("docker.containerInformation")}
          icon={<ContainerIcon />}
          flush
          scroll={false}
        >
          <Facts
            facts={[
              { label: t("docker.name"), value: containerName, mono: true },
              {
                label: t("docker.id"),
                value: containerId.slice(0, 12),
                mono: true,
              },
              ...(stats.pids
                ? [{ label: t("docker.pids"), value: stats.pids }]
                : []),
            ]}
          />
        </Card>
        <Card
          title={t("docker.networkIo")}
          icon={<GlobeIcon />}
          flush
          scroll={false}
        >
          <Facts
            facts={[
              { label: t("docker.input"), value: stats.netInput },
              { label: t("docker.output"), value: stats.netOutput },
            ]}
          />
        </Card>
        <Card
          title={t("docker.blockIo")}
          icon={<DatabaseIcon />}
          flush
          scroll={false}
        >
          <Facts
            facts={[
              { label: t("docker.read"), value: stats.blockRead },
              { label: t("docker.write"), value: stats.blockWrite },
            ]}
          />
        </Card>
      </div>
    </div>
  );
}
