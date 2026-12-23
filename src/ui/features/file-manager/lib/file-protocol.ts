import { saveLocal } from "@/lib/local-storage";
import { createListeners } from "@/lib/listeners";
import { useSyncExternalStore } from "react";

/** Every way to reach files without SSH, and the host setting that turns it on. */
export const REMOTE_PROTOCOLS = {
  ftp: "enableFtp",
  webdav: "enableWebdav",
  smb: "enableSmb",
} as const;
export type RemoteProtocolId = keyof typeof REMOTE_PROTOCOLS;
export const isRemoteProtocol = (value: unknown): value is RemoteProtocolId =>
  typeof value === "string" && Object.hasOwn(REMOTE_PROTOCOLS, value);
export type FileProtocol = "sftp" | RemoteProtocolId;

/** The protocol a person picked for a host, when it has more than one. */
const KEY_PREFIX = "termix-fm-protocol:";
const listeners = createListeners();

function key(hostId: number | string | null | undefined): string | null {
  return hostId == null ? null : KEY_PREFIX + hostId;
}

export function getPreferredProtocol(
  hostId: number | string | null | undefined,
): FileProtocol | null {
  const k = key(hostId);
  if (!k) return null;
  try {
    const value = localStorage.getItem(k);
    return value === "sftp" || isRemoteProtocol(value) ? value : null;
  } catch {
    return null;
  }
}

export function setPreferredProtocol(
  hostId: number | string | null | undefined,
  protocol: FileProtocol,
) {
  const k = key(hostId);
  if (!k) return;
  saveLocal(k, protocol);
  listeners.emit();
}

export function usePreferredProtocol(
  hostId: number | string | null | undefined,
): FileProtocol | null {
  return useSyncExternalStore(listeners.subscribe, () =>
    getPreferredProtocol(hostId),
  );
}
