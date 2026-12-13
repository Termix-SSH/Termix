import { getErrorMessage } from "../error-message";
import { Button } from "@/components/button";
import { Card } from "@/components/card";
import { StatusBadge } from "@/components/status";
import { useConfirm } from "@/components/surface/surface-scope";
import type { DockerContainer } from "../types";
import React from "react";
import {
  Box,
  Play,
  Square,
  RotateCw,
  Pause,
  PlayCircle,
  Trash2,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { useDockerApi } from "../docker-api";
import { UpdateBadge, UpdateButton } from "../updates";

interface ContainerCardProps {
  container: DockerContainer;
  sessionId: string;
  onSelect?: () => void;
  isSelected?: boolean;
  onRefresh?: () => void;
}

export function DockerBadge({ state }: { state: DockerContainer["state"] }) {
  return <StatusBadge state={state} />;
}

export function ContainerCard({
  container,
  sessionId,
  onSelect,
  isSelected = false,
  onRefresh,
}: ContainerCardProps): React.ReactElement {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const docker = useDockerApi();
  const [isStarting, setIsStarting] = React.useState(false);
  const [isStopping, setIsStopping] = React.useState(false);
  const [isRestarting, setIsRestarting] = React.useState(false);
  const [isPausing, setIsPausing] = React.useState(false);
  const [isRemoving, setIsRemoving] = React.useState(false);

  const isLoading =
    isStarting || isStopping || isRestarting || isPausing || isRemoving;

  const containerName = container.name.startsWith("/")
    ? container.name.slice(1)
    : container.name;
  const portsList = (container.ports ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  const handleStart = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsStarting(true);
    try {
      await docker.containerAction(sessionId, container.id, "start");
      toast.success(t("docker.containerStarted", { name: containerName }));
      onRefresh?.();
    } catch (err) {
      toast.error(
        t("docker.failedToStartContainer", {
          name: containerName,
          error: getErrorMessage(err),
        }),
      );
    } finally {
      setIsStarting(false);
    }
  };

  const handleStop = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsStopping(true);
    try {
      await docker.containerAction(sessionId, container.id, "stop");
      toast.success(t("docker.containerStopped", { name: containerName }));
      onRefresh?.();
    } catch (err) {
      toast.error(
        t("docker.failedToStopContainer", {
          name: containerName,
          error: getErrorMessage(err),
        }),
      );
    } finally {
      setIsStopping(false);
    }
  };

  const handleRestart = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsRestarting(true);
    try {
      await docker.containerAction(sessionId, container.id, "restart");
      toast.success(t("docker.containerRestarted", { name: containerName }));
      onRefresh?.();
    } catch (err) {
      toast.error(
        t("docker.failedToRestartContainer", {
          name: containerName,
          error: getErrorMessage(err),
        }),
      );
    } finally {
      setIsRestarting(false);
    }
  };

  const handlePause = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsPausing(true);
    try {
      if (container.state === "paused") {
        await docker.containerAction(sessionId, container.id, "unpause");
        toast.success(t("docker.containerUnpaused", { name: containerName }));
      } else {
        await docker.containerAction(sessionId, container.id, "pause");
        toast.success(t("docker.containerPaused", { name: containerName }));
      }
      onRefresh?.();
    } catch (err) {
      toast.error(
        t("docker.failedToTogglePauseContainer", {
          name: containerName,
          error: getErrorMessage(err),
        }),
      );
    } finally {
      setIsPausing(false);
    }
  };

  const handleRemove = async (e: React.MouseEvent) => {
    e.stopPropagation();
    confirm({
      title:
        t("docker.confirmRemoveContainer", { name: containerName }) +
        (container.state === "running"
          ? " " + t("docker.runningContainerWarning")
          : ""),
      confirmLabel: t("common.remove"),
      cancelLabel: t("common.cancel"),
    }).then((ok) => {
      if (ok)
        void (async () => {
          setIsRemoving(true);
          try {
            await docker.removeContainer(
              sessionId,
              container.id,
              container.state === "running",
            );
            toast.success(
              t("docker.containerRemoved", { name: containerName }),
            );
            onRefresh?.();
          } catch (err) {
            toast.error(
              t("docker.failedToRemoveContainer", {
                name: containerName,
                error: getErrorMessage(err),
              }),
            );
          } finally {
            setIsRemoving(false);
          }
        })();
      return ok;
    });
  };

  return (
    <Card
      className={`flex flex-col overflow-hidden p-0 gap-0 group transition-colors cursor-pointer ${isSelected ? "bg-accent-brand/5" : "hover:bg-muted/30"}`}
      onClick={onSelect}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <Box
            className={`size-3.5 ${container.state === "running" ? "text-accent-brand" : "text-muted-foreground"}`}
          />
          <span className="text-sm font-bold truncate">{containerName}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <UpdateBadge image={container.image} />
          <DockerBadge state={container.state} />
        </div>
      </div>
      <div className="flex flex-col gap-2 px-3 py-2.5">
        <div className="flex flex-col gap-0.5">
          <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-widest">
            {t("docker.image")}
          </span>
          <span className="text-xs font-mono truncate text-foreground/80">
            {container.image}
          </span>
        </div>
        <div className="flex flex-col gap-0.5 mt-1">
          <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-widest">
            {t("docker.ports")}
          </span>
          <div className="flex flex-wrap gap-1 mt-0.5">
            {portsList.length > 0 ? (
              portsList.slice(0, 3).map((p) => (
                <span
                  key={p}
                  className="text-[10px] font-mono px-1 border border-border bg-muted/30"
                >
                  {p}
                </span>
              ))
            ) : (
              <span className="text-[10px] text-muted-foreground italic">
                {t("docker.noPorts")}
              </span>
            )}
          </div>
        </div>
      </div>
      <div className="px-3 py-1.5 border-t border-border flex items-center justify-between opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity">
        <span className="text-[10px] text-muted-foreground italic">
          {container.id.substring(0, 12)}
        </span>
        <div className="flex items-center gap-1">
          <UpdateButton container={container} />
          {container.state !== "running" && (
            <Button
              variant="ghost"
              size="icon-xs"
              className="text-accent-brand"
              disabled={isLoading}
              title={t("docker.start")}
              aria-label={t("docker.start")}
              onClick={handleStart}
            >
              {isStarting ? (
                <RefreshCw className="size-3 animate-spin" />
              ) : (
                <Play className="size-3" />
              )}
            </Button>
          )}
          {container.state === "running" && (
            <Button
              variant="ghost"
              size="icon-xs"
              className="text-destructive"
              disabled={isLoading}
              title={t("docker.stop")}
              aria-label={t("docker.stop")}
              onClick={handleStop}
            >
              {isStopping ? (
                <RefreshCw className="size-3 animate-spin" />
              ) : (
                <Square className="size-3" />
              )}
            </Button>
          )}
          {(container.state === "running" || container.state === "paused") && (
            <Button
              variant="ghost"
              size="icon-xs"
              disabled={isLoading}
              title={
                container.state === "paused"
                  ? t("docker.resume")
                  : t("docker.pause")
              }
              aria-label={
                container.state === "paused"
                  ? t("docker.resume")
                  : t("docker.pause")
              }
              onClick={handlePause}
            >
              {isPausing ? (
                <RefreshCw className="size-3 animate-spin" />
              ) : container.state === "paused" ? (
                <PlayCircle className="size-3" />
              ) : (
                <Pause className="size-3" />
              )}
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            disabled={isLoading || container.state === "exited"}
            title={t("docker.restart")}
            aria-label={t("docker.restart")}
            onClick={handleRestart}
          >
            {isRestarting ? (
              <RefreshCw className="size-3 animate-spin" />
            ) : (
              <RotateCw className="size-3" />
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-destructive"
            disabled={isLoading}
            title={t("docker.remove")}
            aria-label={t("docker.remove")}
            onClick={handleRemove}
          >
            <Trash2 className="size-3" />
          </Button>
        </div>
      </div>
    </Card>
  );
}
