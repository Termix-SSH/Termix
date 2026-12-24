import type { ServerTarget } from "./api";

// What was last typed for a server, kept in memory for this run of the app,
// so trying again (or the dialog opening anew) still sends the proxy headers
// a login proxy needs. Never written to disk.
let lastTarget: ServerTarget | null = null;

export function getLastLinkTarget() {
  return lastTarget;
}

export function setLastLinkTarget(value: ServerTarget) {
  lastTarget = value;
}

/** Test seam. */
export function forgetLastLinkTarget(): void {
  lastTarget = null;
}
