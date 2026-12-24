/** "running" as "Running", in the user's language when Termix knows the word. */

export function containerStateLabel(
  state: string,
  t: (key: string) => string,
): string {
  const key = LABELS[state.toLowerCase()];
  if (key) return t(key);
  return state ? state[0].toUpperCase() + state.slice(1) : "";
}

export const LABELS: Record<string, string> = {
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
