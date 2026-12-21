import React from "react";
import { useTranslation } from "@/app-api";
import { StatusBadge, type StatusTone } from "@/components/status";

const LABELS: Record<string, string> = {
  running: "docker.stateRunning",
  paused: "docker.statePaused",
  exited: "docker.stateExited",
  restarting: "docker.stateRestarting",
  created: "docker.stateCreated",
  dead: "docker.stateDead",
  removing: "docker.stateRemoving",
  healthy: "docker.stateHealthy",
  unhealthy: "docker.stateUnhealthy",
  starting: "docker.stateStarting",
};

/** "running" as "Running", in the user's language when Termix knows the word. */
export function containerStateLabel(
  state: string,
  t: (key: string) => string,
): string {
  const key = LABELS[state.toLowerCase()];
  if (key) return t(key);
  return state ? state[0].toUpperCase() + state.slice(1) : "";
}

/** A container or service state as a pill, with the same words everywhere. */
export function ContainerStateBadge({
  state,
  tone,
  title,
  children,
}: {
  state: string;
  tone?: StatusTone;
  title?: string;
  children?: React.ReactNode;
}): React.ReactElement {
  const { t } = useTranslation();
  return (
    <span title={title} className="inline-flex">
      <StatusBadge state={state} tone={tone}>
        {children ?? containerStateLabel(state, t)}
      </StatusBadge>
    </span>
  );
}
