import { type Host, type HostFolder } from "@/types/ui-types";
import { type StatusValue } from "@/lib/server-status-store";
import { isFolder } from "./tree/visible-rows";

type GetStatus = (hostId: number) => StatusValue;

const withStatus = new WeakMap<Host, Host>();
const folderWithStatus = new WeakMap<HostFolder, HostFolder>();

const sameItems = <T>(a: T[] | undefined, b: T[] | undefined) =>
  a?.length === b?.length && (a?.every((item, i) => item === b?.[i]) ?? true);

/** A host and its sub hosts with the live status on them. */
function liveHost(host: Host, getStatus: GetStatus): Host {
  let childHosts = host.childHosts?.map((child) => liveHost(child, getStatus));
  if (sameItems(childHosts, host.childHosts)) childHosts = host.childHosts;
  const status =
    host.statusCheckEnabled === false ? undefined : getStatus(Number(host.id));
  if (host.status === status && childHosts === host.childHosts) return host;
  // Same source host and status gives the same object, so memo rows skip.
  const kept = withStatus.get(host);
  if (kept && kept.status === status && sameItems(kept.childHosts, childHosts))
    return kept;
  const next = { ...host, status, online: status === "online" };
  if (childHosts) next.childHosts = childHosts;
  withStatus.set(host, next);
  return next;
}

/**
 * Copies each host's live status onto the tree so sorting, filtering and
 * grouping by status read the same value as the row's dot. A host with
 * status checks off gets no status.
 */
export function withLiveStatus(
  folder: HostFolder,
  getStatus: GetStatus,
): HostFolder {
  const children = folder.children.map((child) =>
    isFolder(child)
      ? withLiveStatus(child, getStatus)
      : liveHost(child as Host, getStatus),
  );
  // A folder with nothing new under it stays the same object too.
  const kept = folderWithStatus.get(folder);
  if (kept && sameItems(kept.children, children)) return kept;
  const next = { ...folder, children };
  folderWithStatus.set(folder, next);
  return next;
}

/** The flat-list version of withLiveStatus. */
export function withLiveHostStatus(
  hosts: Host[],
  getStatus: GetStatus,
): Host[] {
  return withLiveStatus({ name: "", children: hosts }, getStatus)
    .children as Host[];
}
