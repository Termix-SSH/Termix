export type StatusTone = "ok" | "warn" | "bad" | "info" | "idle";

/** The tone for a state word like "running" or "failed". Unknown words are idle. */
export function statusTone(state: string | null | undefined): StatusTone {
  if (!state) return "idle";
  const key = state.toLowerCase().replace(/[\s-]+/g, "_");
  return WORDS[key] ?? WORDS[key.replace(/_/g, "")] ?? "idle";
}

// Common state words, so most callers only pass the state.

const WORDS: Record<string, StatusTone> = {
  running: "ok",
  up: "ok",
  online: "ok",
  active: "ok",
  healthy: "ok",
  ready: "ok",
  ok: "ok",
  success: "ok",
  succeeded: "ok",
  done: "ok",
  completed: "ok",
  enabled: "ok",
  connected: "ok",
  bound: "ok",
  compliant: "ok",
  pending: "warn",
  paused: "warn",
  restarting: "warn",
  starting: "warn",
  stopping: "warn",
  waiting: "warn",
  degraded: "warn",
  warn: "warn",
  warning: "warn",
  unhealthy: "warn",
  drifted: "warn",
  pending_approval: "warn",
  needs_interaction: "warn",
  interrupted: "warn",
  update: "info",
  created: "idle",
  exited: "idle",
  stopped: "idle",
  inactive: "idle",
  disabled: "idle",
  offline: "bad",
  down: "bad",
  dead: "bad",
  failed: "bad",
  fail: "bad",
  error: "bad",
  crashloopbackoff: "bad",
};
