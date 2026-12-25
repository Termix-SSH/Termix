import { type Host, type HostFolder } from "@/types/ui-types";
import { type StatusValue } from "@/lib/server-status-store";
import { isFolder } from "./tree/visible-rows";

const withStatus = new WeakMap<Host, Host>();
const folderWithStatus = new WeakMap<HostFolder, HostFolder>();

/**
 * Copies each host's live status onto the tree so sorting, filtering and
 * grouping by status read the same value as the row's dot. A host with
 * status checks off gets no status.
 */
export function withLiveStatus(
  folder: HostFolder,
  getStatus: (hostId: number) => StatusValue,
): HostFolder {
  const children = folder.children.map((child) => {
    if (isFolder(child)) return withLiveStatus(child, getStatus);
    const host = child as Host;
    const status =
      host.statusCheckEnabled === false
        ? undefined
        : getStatus(Number(host.id));
    if (host.status === status) return host;
    // Same source host and status gives the same object, so memo rows skip.
    const kept = withStatus.get(host);
    if (kept && kept.status === status) return kept;
    const next = { ...host, status, online: status === "online" };
    withStatus.set(host, next);
    return next;
  });
  // A folder with nothing new under it stays the same object too.
  const kept = folderWithStatus.get(folder);
  if (kept?.children.every((child, i) => child === children[i])) return kept;
  const next = { ...folder, children };
  folderWithStatus.set(folder, next);
  return next;
}

/** The flat-list version of withLiveStatus. */
export function withLiveHostStatus(
  hosts: Host[],
  getStatus: (hostId: number) => StatusValue,
): Host[] {
  return withLiveStatus({ name: "", children: hosts }, getStatus)
    .children as Host[];
}
