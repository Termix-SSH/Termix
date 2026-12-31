import React from "react";
import { SubPage } from "@/components/sub-page";
import { useCanChange } from "./can-change";
import { ContainerPage } from "./containers/ContainerPage";
import { ContainersView } from "./containers/ContainersView";
import { ContainerFilesView } from "./files/ContainerFilesView";
import type { useBrowse } from "./files/use-browse";
import { ResourcesView } from "./resources/ResourcesView";
import { StacksView } from "./stacks/StacksView";
import type { DockerContainer, DockerHost, DockerValidation } from "./types";
import type { Rollbacks } from "@/features/docker/use-rollbacks";
import type { useContainers } from "./use-containers";
import type { ViewState } from "./use-view-state";

const CreateContainerPage = React.lazy(() =>
  import("./create/CreateContainerPage").then((m) => ({
    default: m.CreateContainerPage,
  })),
);
const DiskView = React.lazy(() =>
  import("./disk/DiskView").then((m) => ({ default: m.DiskView })),
);

/** The part of the Docker screen under the status: whatever is open. */
export function DockerBody({
  sessionId,
  host,
  validation,
  isVisible,
  nav,
  list,
  state,
  rollbacks,
  files,
}: {
  sessionId: string;
  host: DockerHost;
  validation: DockerValidation | null;
  isVisible: boolean;
  nav: React.ReactNode;
  list: ReturnType<typeof useContainers>;
  state: ViewState;
  rollbacks: Rollbacks;
  files: ReturnType<typeof useBrowse>;
}) {
  const canChange = useCanChange();
  const { view, open, setOpen, creating, setCreating, setView } = state;
  const { containers, refresh } = list;
  const features = validation?.features;
  const makes = canChange && !!features?.create;
  const create = makes ? (image?: string) => setCreating({ image }) : undefined;
  const duplicate = makes
    ? (container: DockerContainer) => setCreating({ copyOf: container.id })
    : undefined;

  if (creating) {
    return (
      <React.Suspense fallback={null}>
        <CreateContainerPage
          sessionId={sessionId}
          runtime={validation?.runtime ?? "docker"}
          image={creating.image}
          copyOf={creating.copyOf}
          onCancel={() => setCreating(null)}
          onDone={() => {
            setCreating(null);
            setOpen(null);
            setView("containers");
            refresh();
          }}
        />
      </React.Suspense>
    );
  }

  if (view === "containers" && open) {
    // An update or going back makes the container again under a new id.
    const container =
      containers.find((item) => item.id === open.id) ??
      containers.find((item) => item.name === open.name);
    return (
      <ContainerPage
        sessionId={sessionId}
        container={container}
        host={host}
        tab={open.tab}
        onTab={(tab) => setOpen({ ...open, tab })}
        onBack={() => setOpen(null)}
        onRefresh={refresh}
        onDuplicate={duplicate}
        rollbacks={rollbacks}
        canRestartPolicy={!!features?.restartPolicy}
        canBrowse={!!features?.create}
        isVisible={isVisible}
      />
    );
  }

  if (view === "containers") {
    return (
      <ContainersView
        nav={nav}
        sessionId={sessionId}
        containers={containers}
        loaded={list.loaded}
        error={list.error}
        onRefresh={refresh}
        onOpen={(container, tab) =>
          setOpen({ id: container.id, name: container.name, tab })
        }
        onCreate={create}
        onDuplicate={duplicate}
        rollbacks={rollbacks}
        canBrowse={!!files.browse}
      />
    );
  }

  if (view === "stacks") {
    return <StacksView sessionId={sessionId} host={host} nav={nav} />;
  }

  if (view === "disk") {
    return (
      <React.Suspense fallback={null}>
        <DiskView sessionId={sessionId} nav={nav} />
      </React.Suspense>
    );
  }

  if (files.browsed) {
    return (
      <SubPage onBack={files.close} title={files.browsed.name} scroll={false}>
        <ContainerFilesView
          dockerSessionId={sessionId}
          kind={files.browsed.kind}
          target={files.browsed.name}
          name={files.browsed.name}
          hostAddress={host.ip}
          isVisible={isVisible}
        />
      </SubPage>
    );
  }

  const { browse } = files;
  return (
    <ResourcesView
      key={view}
      sessionId={sessionId}
      section={view}
      nav={nav}
      onCreateContainer={create}
      onBrowse={
        browse && view !== "networks"
          ? (name) =>
              void browse({
                kind: view === "volumes" ? "volume" : "image",
                name,
              })
          : undefined
      }
    />
  );
}
