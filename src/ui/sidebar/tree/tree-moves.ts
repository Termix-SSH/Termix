import { canMoveHost } from "@/hosts/editor/host-permissions";
import type { Host, HostFolder } from "@/types/ui-types";
import {
  buildReorderRows,
  collectOrderableRows,
  ROOT_PARENT,
  rowKind,
} from "./visible-rows";

/** The dragged hosts that may be moved. One shared host must not fail all. */
export function movableHosts(
  hostsById: Map<string, Host>,
  ids: string[],
): string[] {
  return ids.filter((id) => {
    const host = hostsById.get(id);
    return !host || canMoveHost(host);
  });
}

/** Folders that lose their last host when these hosts move to `target`. */
export function emptiedFolders(
  hosts: Host[],
  movingIds: string[],
  target: string,
): string[] {
  const moving = new Set(movingIds);
  const left = new Set<string>();
  const kept = new Set<string>();
  for (const host of hosts) {
    if (!host.folder) continue;
    if (moving.has(host.id)) left.add(host.folder);
    else kept.add(host.folder);
  }
  return [...left].filter((path) => path !== target && !kept.has(path));
}

/** Whether a host is one of `ids` or sits somewhere under one. */
export function isNestedUnder(
  hostsById: Map<string, Host>,
  hostId: string,
  ids: string[],
): boolean {
  const seen = new Set<string>();
  let current: string | null | undefined = hostId;
  while (current && !seen.has(current)) {
    if (ids.includes(current)) return true;
    seen.add(current);
    current = hostsById.get(current)?.parentHostId;
  }
  return false;
}

/**
 * Where a folder ends up when put inside `target`. Null when that changes
 * nothing, goes into itself or lands on a folder that is already there.
 */
export function movedFolderPath(
  paths: string[],
  source: string,
  target: string,
): string | null {
  const name = source.split(" / ").at(-1) ?? source;
  const path = target ? `${target} / ${name}` : name;
  const inside = source === target || target.startsWith(`${source} / `);
  if (inside || source === path || paths.includes(path)) return null;
  return path;
}

/** The row one place up or down beside this one. */
export function neighbourRow(
  children: (Host | HostFolder)[],
  key: string,
  by: 1 | -1,
) {
  const rows = buildReorderRows(collectOrderableRows(children)).filter(
    (row) => rowKind(row.key) === rowKind(key),
  );
  const parent = rows.find((row) => row.key === key)?.parentKey;
  const beside = rows.filter((row) => row.parentKey === parent);
  const at = beside.findIndex((row) => row.key === key) + by;
  return beside[at] && { key: beside[at].key, at, beside };
}

/** The folders a row may be moved to; "" is outside any folder. */
export function folderChoices(
  key: string,
  hostsById: Map<string, Host>,
  paths: string[],
): string[] {
  const own = key.slice(key.indexOf(":") + 1);
  const folder = rowKind(key) === "folder";
  const now = folder
    ? own.split(" / ").slice(0, -1).join(" / ")
    : (hostsById.get(own)?.folder ?? "");
  return ["", ...paths].filter(
    (path) =>
      path !== now &&
      !(folder && (path === own || path.startsWith(`${own} / `))),
  );
}

/**
 * What to save on a host dropped beside a row under another parent. The
 * parent is a row key ("folder:Lab", "host:11" or the root), not a path.
 */
export function placementOf(parentKey: string) {
  if (parentKey === ROOT_PARENT) return { folder: "", parentHostId: null };
  if (parentKey.startsWith("folder:"))
    return {
      folder: parentKey.slice("folder:".length),
      parentHostId: null,
    };
  return { folder: "", parentHostId: Number(parentKey.slice("host:".length)) };
}

/** A folder's hosts with one more at the end, in the order they show. */
export function withLastHost(
  hosts: Host[],
  folder: string,
  hostId: string,
): { id: string; sortOrder?: number | null }[] {
  const there = hosts.filter(
    (host) => host.folder === folder && host.id !== hostId,
  );
  return [
    ...there.filter((host) => host.sortOrder != null),
    ...there.filter((host) => host.sortOrder == null),
    { id: hostId },
  ];
}
