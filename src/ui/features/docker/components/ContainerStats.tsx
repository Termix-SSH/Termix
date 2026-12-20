import React from "react";
import { useTranslation } from "@/app-api";
import { EmptyState } from "@/components/empty-state";
import { ErrorLine, SectionHeading } from "@/components/form-row";
import { PulseIcon } from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { Meter } from "@/components/meter";
import { useAdaptivePolling } from "@/hooks/use-adaptive-polling";
import { getErrorMessage } from "../error-message";
import { useDockerApi } from "../docker-api";
import type { DockerStats } from "../types";

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 text-normal">
      <span className="text-fg-dim">{label}</span>
      <span className="font-mono text-fg">{value}</span>
    </div>
  );
}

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
    <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto">
      <div className="flex max-w-form-width flex-col gap-4 p-4">
        {error && <ErrorLine>{error}</ErrorLine>}
        <Meter
          label={t("docker.cpuUsage")}
          percent={parseFloat(stats.cpu) || 0}
          value={stats.cpu}
        />
        <Meter
          label={t("docker.memoryUsage")}
          percent={parseFloat(stats.memoryPercent) || 0}
          value={`${stats.memoryUsed} / ${stats.memoryLimit}`}
        />
        <div className="flex flex-col gap-2">
          <SectionHeading title={t("docker.networkIo")} />
          <Fact label={t("docker.input")} value={stats.netInput} />
          <Fact label={t("docker.output")} value={stats.netOutput} />
        </div>
        <div className="flex flex-col gap-2">
          <SectionHeading title={t("docker.blockIo")} />
          <Fact label={t("docker.read")} value={stats.blockRead} />
          <Fact label={t("docker.write")} value={stats.blockWrite} />
        </div>
        <div className="flex flex-col gap-2">
          <SectionHeading title={t("docker.containerInformation")} />
          <Fact label={t("docker.name")} value={containerName} />
          <Fact label={t("docker.id")} value={containerId.slice(0, 12)} />
          {stats.pids && <Fact label={t("docker.pids")} value={stats.pids} />}
        </div>
      </div>
    </div>
  );
}
