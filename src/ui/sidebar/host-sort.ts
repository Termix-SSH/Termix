import { type Host, type HostFolder } from "@/types/ui-types";
import { type SortKey } from "@/types/host-sidebar-preferences";

export type { SortKey };

type Item = Host | HostFolder;

function isFolder(item: Item): item is HostFolder {
  return "children" in item;
}

const byName = (a: Item, b: Item) => a.name.localeCompare(b.name);

const byIp = (a: Host, b: Host) =>
  a.ip.localeCompare(b.ip, undefined, { numeric: true });

/** The order set by hand, then anything never moved, by name. */
function byHand(a: Item, b: Item) {
  if (a.sortOrder == null && b.sortOrder == null) return byName(a, b);
  if (a.sortOrder == null) return 1;
  if (b.sortOrder == null) return -1;
  return a.sortOrder - b.sortOrder;
}

const HOST_ORDER: Record<SortKey, (a: Host, b: Host) => number> = {
  default: () => 0,
  "name-asc": byName,
  "name-desc": (a, b) => byName(b, a),
  "ip-asc": byIp,
  "ip-desc": (a, b) => byIp(b, a),
  "status-online": (a, b) => Number(b.online) - Number(a.online),
  "status-offline": (a, b) => Number(a.online) - Number(b.online),
  manual: byHand,
};

/**
 * Sorts trees in one order. A folder or host it has already sorted comes back
 * as the same object, so a change to one host leaves the other rows alone.
 */
export function hostTreeSorter(
  key: SortKey,
  pinnedFirst = false,
): (folder: HostFolder) => HostFolder {
  if (key === "default" && !pinnedFirst) return (folder) => folder;

  const hosts = (a: Host, b: Host) => {
    if (pinnedFirst && !!a.pin !== !!b.pin) return b.pin ? 1 : -1;
    return HOST_ORDER[key](a, b);
  };
  // Folders come first, by hand or by name.
  const folders = key === "manual" ? byHand : byName;
  const items = (a: Item, b: Item) => {
    if (isFolder(a)) return isFolder(b) ? folders(a, b) : -1;
    return isFolder(b) ? 1 : hosts(a, b);
  };

  const sortedHosts = new WeakMap<Host, Host>();
  /** A host's sub hosts sort like any other hosts. */
  const withChildren = (host: Host): Host => {
    if (!host.childHosts) return host;
    let sorted = sortedHosts.get(host);
    if (!sorted) {
      sorted = {
        ...host,
        childHosts: [...host.childHosts].sort(hosts).map(withChildren),
      };
      sortedHosts.set(host, sorted);
    }
    return sorted;
  };

  const sortedFolders = new WeakMap<HostFolder, HostFolder>();
  const sort = (folder: HostFolder): HostFolder => {
    let sorted = sortedFolders.get(folder);
    if (!sorted) {
      sorted = {
        ...folder,
        children: [...folder.children]
          .sort(items)
          .map((child) =>
            isFolder(child) ? sort(child) : withChildren(child),
          ),
      };
      sortedFolders.set(folder, sorted);
    }
    return sorted;
  };
  return sort;
}

export function sortHostTree(
  folder: HostFolder,
  key: SortKey,
  pinnedFirst = false,
): HostFolder {
  return hostTreeSorter(key, pinnedFirst)(folder);
}
