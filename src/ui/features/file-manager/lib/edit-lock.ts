import { createListeners } from "@/lib/listeners";
import { useSyncExternalStore } from "react";
import type { SSHHost } from "../host-types";

/**
 * A per host guard against misclicks: while locked, the file manager only
 * browses, opens, previews and downloads. It is not a permission.
 */
const KEY_PREFIX = "termix-fm-locked:";
const listeners = createListeners();

function key(hostId: number | string | null | undefined): string | null {
  return hostId == null ? null : KEY_PREFIX + hostId;
}

/** The files of a Docker image can only be looked at. */
export const isReadOnlyHost = (host: SSHHost | null | undefined) =>
  host?.quickConnectLogin?.protocol === "container" &&
  host.quickConnectLogin.fields?.kind === "image";

export function isEditLocked(host: SSHHost | null | undefined) {
  if (isReadOnlyHost(host)) return true;
  const k = key(host?.id);
  if (!k) return false;
  try {
    return localStorage.getItem(k) === "1";
  } catch {
    return false;
  }
}

export function setEditLocked(
  hostId: number | string | null | undefined,
  locked: boolean,
) {
  const k = key(hostId);
  if (!k) return;
  try {
    if (locked) localStorage.setItem(k, "1");
    else localStorage.removeItem(k);
  } catch {
    // Storage blocked, the lock just won't stick.
  }
  listeners.emit();
}

export function useEditLocked(host: SSHHost | null | undefined) {
  return useSyncExternalStore(listeners.subscribe, () => isEditLocked(host));
}
