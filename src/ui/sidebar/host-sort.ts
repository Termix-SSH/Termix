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

export function sortHostTree(
  folder: HostFolder,
  key: SortKey,
  pinnedFirst = false,
): HostFolder {
  if (key === "default" && !pinnedFirst) return folder;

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
  /** A host's sub hosts sort like any other hosts. */
  const withChildren = (host: Host): Host =>
    host.childHosts
      ? {
          ...host,
          childHosts: [...host.childHosts].sort(hosts).map(withChildren),
        }
      : host;

  return {
    ...folder,
    children: [...folder.children]
      .sort(items)
      .map((child) =>
        isFolder(child)
          ? sortHostTree(child, key, pinnedFirst)
          : withChildren(child),
      ),
  };
}
