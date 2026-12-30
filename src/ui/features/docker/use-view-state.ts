import React from "react";
import type { DockerView } from "./DockerViews";
import type { ContainerPageTab } from "./containers/ContainersView";
import type { DockerContainer } from "./types";

export interface OpenContainer {
  id: string;
  name: string;
  tab: ContainerPageTab;
}

/** What the Docker screen is showing: a view, a container or the form. */
export function useViewState({
  hostId,
  stacksOn,
  focus,
  containers,
  loaded,
}: {
  hostId: number | undefined;
  stacksOn: boolean;
  /** A container to open, by name, like one picked in a host tree. */
  focus?: { container?: string };
  containers: DockerContainer[];
  loaded: boolean;
}) {
  const [view, setView] = React.useState<DockerView>("containers");
  React.useEffect(() => {
    if (!stacksOn && view === "stacks") setView("containers");
  }, [stacksOn, view]);
  const [open, setOpen] = React.useState<OpenContainer | null>(null);
  const [creating, setCreating] = React.useState<{
    image?: string;
    copyOf?: string;
  } | null>(null);
  React.useEffect(() => {
    setOpen(null);
    setCreating(null);
  }, [hostId]);

  // Opens the container a host tree asked for once the list has loaded.
  // A new focus object asks again, even for the same container.
  React.useEffect(() => {
    const name = focus?.container;
    if (!name || !loaded) return;
    const match = containers.find(
      (container) => container.name === name || container.id === name,
    );
    if (!match) return;
    setView("containers");
    setOpen({ id: match.id, name: match.name, tab: "logs" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opens once per focus, not on each list refresh
  }, [focus, loaded]);

  return { view, setView, open, setOpen, creating, setCreating };
}

export type ViewState = ReturnType<typeof useViewState>;
