import React from "react";
import { CarefulHostContext } from "@/components/surface/careful-confirm";
import { useHost, useTabs, useTranslation } from "@/app-api";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { ToolStatus } from "@/shell/frame/ToolStatus";
import { ConnectionLogProvider } from "@/components/connection/ConnectionLogContext";
import { shareAllows } from "@/hosts/editor/host-permissions";
import { CanChangeContext } from "./can-change";
import { DockerBody } from "./DockerBody";
import {
  DockerConnecting,
  DockerPrompts,
  DockerUnavailable,
} from "./DockerStates";
import { DockerViews } from "./DockerViews";
import { useDockerApi } from "./docker-api";
import { useBrowse } from "./files/use-browse";
import { useRollbacks } from "@/features/docker/use-rollbacks";
import { DockerVisibleContext } from "./use-docker-polling";
import {
  dockerEnabled,
  stacksEnabledForHost,
  toDockerHost,
  type DockerContainer,
  type DockerHost,
} from "./types";
import { UpdatesProvider } from "./updates";
import { useUpdateChecker } from "@/features/docker/use-updates";
import { useContainers } from "./use-containers";
import { useDockerConnection } from "./use-docker-connection";
import { useViewState } from "./use-view-state";

export interface DockerScreenProps {
  host?: DockerHost;
  isVisible?: boolean;
  onClose?: () => void;
  /** Opens the host editor from the connection screen. */
  onEditHost?: () => void;
  onOpenTerminal?: () => void;
  /** A container to open, by name, like one picked in a host tree. */
  focus?: { container?: string };
}

/** Stacks show when an admin and the host both turned them on. */
function useStacksOn(host: DockerHost | undefined): boolean {
  const docker = useDockerApi();
  const [adminOn, setAdminOn] = React.useState(false);
  React.useEffect(() => {
    let cancelled = false;
    docker
      .stacksStatus()
      .then((status) => {
        if (!cancelled) setAdminOn(status.enabled);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [docker]);
  return adminOn && stacksEnabledForHost(host);
}

function useStatusLine(
  containers: DockerContainer[],
  version: string | undefined,
  runtime: string | undefined,
): string {
  const { t } = useTranslation();
  const running = containers.filter((c) => c.state === "running").length;
  const counts = t("card.counts", {
    running,
    stopped: containers.length - running,
  });
  // Until the list is there, 0 running would be wrong.
  if (!version) return containers.length > 0 ? counts : "";
  return `${counts} | ${t("docker.version", {
    runtime: runtime === "podman" ? "Podman" : "Docker",
    version,
  })}`;
}

function DockerScreenInner({
  host,
  isVisible = true,
  onClose,
  onEditHost,
  onOpenTerminal,
  focus,
}: DockerScreenProps): React.ReactElement {
  const { t } = useTranslation();
  const tabs = useTabs();
  // The shell keeps the host current after an edit. A standalone window has
  // no shell, so it keeps the host it was given.
  const record = useHost(host?.id);
  const current = React.useMemo(
    () => (record ? toDockerHost(record) : host),
    [record, host],
  );
  const enabled = dockerEnabled(current);
  const connection = useDockerConnection({
    host: current,
    enabled,
    isVisible,
    onGiveUp: () => onClose?.(),
  });
  const { sessionId, validation } = connection;
  const ready = !!sessionId && !!validation?.available;
  const active = ready && isVisible;
  const stacksOn = useStacksOn(current);

  const hostId = current?.id;
  const list = useContainers({
    sessionId,
    hostId,
    active,
    onSessionGone: connection.reconnect,
  });
  const { containers, loaded, refresh } = list;
  const state = useViewState({ hostId, stacksOn, focus, containers, loaded });
  // An update or going back changes what is kept, so both are read again.
  const reloadRollbacks = React.useRef(() => {});
  const changed = React.useCallback(() => {
    refresh();
    reloadRollbacks.current();
  }, [refresh]);
  const rollbacks = useRollbacks(sessionId, active, refresh, hostId);
  reloadRollbacks.current = rollbacks.reload;
  const updates = useUpdateChecker(sessionId, active, changed, hostId);
  const files = useBrowse(sessionId ?? null, !!validation?.features?.create);
  const status = useStatusLine(
    containers,
    validation?.version,
    validation?.runtime,
  );

  if (!current || !enabled) {
    return (
      <ConnectionScreen
        status="error"
        unavailable={{
          title: t("docker.notEnabled"),
          hint: t("docker.notEnabledHint"),
        }}
      />
    );
  }

  const prompts = <DockerPrompts connection={connection} host={current} />;

  if (validation && !validation.available) {
    return (
      <DockerUnavailable
        host={current}
        validation={validation}
        onCheckAgain={connection.reconnect}
        onSettings={
          record
            ? () =>
                tabs.openTab(record, "host-edit", {
                  data: { group: "docker" },
                })
            : undefined
        }
      />
    );
  }

  if (!ready) {
    return (
      <>
        <DockerConnecting
          host={current}
          connection={connection}
          onEditHost={onEditHost}
          onOpenTerminal={onOpenTerminal}
          onClose={onClose}
        />
        {prompts}
      </>
    );
  }

  const viewTabs = (
    <DockerViews
      value={state.view}
      onChange={(next) => {
        state.setView(next);
        state.setOpen(null);
        files.close();
      }}
      stacks={stacksOn}
      disk={!!validation?.features?.diskUse}
    />
  );

  return (
    <DockerVisibleContext.Provider value={isVisible}>
      <CarefulHostContext.Provider value={current.id}>
        <CanChangeContext.Provider value={shareAllows(current, "edit")}>
          <div className="flex h-full min-h-0 w-full min-w-0 flex-col">
            <ToolStatus>{status}</ToolStatus>
            <UpdatesProvider value={updates.value}>
              <DockerBody
                sessionId={sessionId}
                host={current}
                validation={validation}
                isVisible={isVisible}
                nav={viewTabs}
                list={list}
                state={state}
                rollbacks={rollbacks}
                files={files}
              />
            </UpdatesProvider>
            {prompts}
          </div>
        </CanChangeContext.Provider>
      </CarefulHostContext.Provider>
    </DockerVisibleContext.Provider>
  );
}

/** The Docker tool of a host: containers, stacks, images, volumes, networks. */
export function DockerScreen(props: DockerScreenProps): React.ReactElement {
  return (
    <ConnectionLogProvider>
      <DockerScreenInner {...props} />
    </ConnectionLogProvider>
  );
}
