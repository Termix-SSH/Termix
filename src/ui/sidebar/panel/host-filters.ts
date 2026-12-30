import { enabledHostProtocols } from "@/registry/host-protocols";
import type { HostSidebarFilterState } from "@/types/host-sidebar-preferences";
import type { Host, HostFolder } from "@/types/ui-types";
import { isFolder } from "../tree/visible-rows";

export type FilterState = HostSidebarFilterState;

export const DEFAULT_FILTERS: FilterState = {
  status: [],
  authType: [],
  protocol: [],
  features: [],
  tags: [],
};

/** A host's auth type, an old alias read as the type that replaced it. */
export type AuthOf = (host: Host) => string | undefined;

/** Plugin id to the host setting that switches it on. */
export type HostSwitches = Record<string, string>;

export function filtersActive(filters: FilterState): boolean {
  return Object.values(filters).some((values) => values.length > 0);
}

/** Nothing picked, or the host is one of the picked. */
function oneOf<T>(picked: T[], matches: (value: T) => boolean): boolean {
  return picked.length === 0 || picked.some(matches);
}

function statusMatches(host: Host, status: string): boolean {
  if (status === "online") return !!host.online;
  if (status === "offline") return host.status === "offline";
  return !!host.pin;
}

function hostPassesFilters(
  host: Host,
  filters: FilterState,
  switches: HostSwitches,
  authOf: AuthOf,
): boolean {
  const protocols = [
    ...(host.enableSsh ? ["ssh"] : []),
    ...enabledHostProtocols(host).map((protocol) => protocol.id),
  ];
  // A saved filter for a plugin that is gone or off is ignored.
  const features = filters.features.filter((id) => switches[id]);
  return (
    oneOf(filters.status, (status) => statusMatches(host, status)) &&
    oneOf(filters.authType, (type) => type === authOf(host)) &&
    oneOf(filters.protocol, (id) => protocols.includes(id)) &&
    oneOf(
      features,
      (id) => host.pluginSettings?.[id]?.[switches[id]] === true,
    ) &&
    oneOf(filters.tags, (tag) => !!host.tags?.includes(tag))
  );
}

/**
 * Leaves the hosts that pass, along with the folders and parent hosts needed
 * to reach them. A folder or host it has seen comes back as the same object.
 */
export function hostTreeFilter(
  filters: FilterState,
  switches: HostSwitches,
  authOf: AuthOf,
): (folder: HostFolder) => HostFolder {
  if (!filtersActive(filters)) return (folder) => folder;

  const hosts = new WeakMap<Host, Host | null>();
  const keepHost = (host: Host): Host | null => {
    let kept = hosts.get(host);
    if (kept !== undefined) return kept;
    const childHosts = (host.childHosts ?? [])
      .map(keepHost)
      .filter((child) => child !== null);
    if (
      childHosts.length === 0 &&
      !hostPassesFilters(host, filters, switches, authOf)
    )
      kept = null;
    else if (childHosts.length === (host.childHosts?.length ?? 0)) kept = host;
    else
      kept = {
        ...host,
        childHosts: childHosts.length > 0 ? childHosts : undefined,
      };
    hosts.set(host, kept);
    return kept;
  };

  const folders = new WeakMap<HostFolder, HostFolder>();
  const keepFolder = (folder: HostFolder): HostFolder => {
    let kept = folders.get(folder);
    if (!kept) {
      const children = folder.children
        .map((child) => (isFolder(child) ? keepFolder(child) : keepHost(child)))
        .filter((child): child is Host | HostFolder => {
          if (child === null) return false;
          return !isFolder(child) || child.children.length > 0;
        });
      kept = { ...folder, children };
      folders.set(folder, kept);
    }
    return kept;
  };
  return keepFolder;
}
