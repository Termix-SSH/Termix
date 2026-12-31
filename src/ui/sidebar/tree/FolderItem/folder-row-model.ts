import { kit } from "@/components/kit-looks";
import {
  authOverrideProtocols,
  canOverrideHostAuth,
} from "@/hosts/editor/host-permissions";
import { statusCheckEnabled } from "@/sidebar/tree/HostItem/host-row-format";
import type { HostFolder } from "@/types/ui-types";
import { collectAllHosts } from "../visible-rows";
import { folderHostCount } from "./folder-host-count";

/** What a folder's row says, worked out from the folder and what is in it. */
export function folderRowModel(folder: HostFolder, showPaths: boolean) {
  const path = folder.path ?? folder.name;
  const isSmart = folder.smartId !== undefined;
  // Synthetic group headers (group-by tag/status/etc.) are not real folders, so
  // they can't be edited, deleted, or used as drop targets.
  const isGroup = path.startsWith("__group__:");
  // Groups and smart folders are views of hosts that live elsewhere.
  const virtual = isGroup || isSmart;
  // Nested folders show their parent path as a muted breadcrumb so depth stays
  // legible even when a folder is reached via search auto-expand rather than
  // by manually opening every ancestor.
  const segments = virtual || !showPaths ? [] : path.split(" / ");
  const hosts = collectAllHosts(folder.children);
  const sharedHosts = virtual ? [] : hosts.filter((h) => h.isShared);
  // A folder whose hosts are all managed by a plugin is managed too.
  const allManaged = !isSmart && hosts.length > 0 && hosts.every((h) => h.lock);
  return {
    path,
    isSmart,
    isGroup,
    virtual,
    breadcrumb: segments.length > 1 ? segments.slice(0, -1).join(" / ") : null,
    hosts,
    total: folderHostCount(folder),
    // The tree puts each host's live status on it.
    online: hosts.filter((h) => statusCheckEnabled(h) && h.status === "online")
      .length,
    sharedHosts,
    loginProtocols:
      sharedHosts.length > 0
        ? authOverrideProtocols().filter((protocol) =>
            sharedHosts.some((h) => canOverrideHostAuth(h, protocol)),
          )
        : [],
    // It belongs to whoever shared the hosts, so nothing here can change it.
    foreign:
      !virtual &&
      !folder.saved &&
      sharedHosts.length > 0 &&
      sharedHosts.length === hosts.length,
    managedBy: allManaged ? (hosts[0].lock?.pluginName ?? null) : null,
  };
}

export function folderRowClass({
  canDrag,
  shaded,
  dropTarget,
  dragging,
}: {
  canDrag: boolean;
  shaded: boolean;
  dropTarget: boolean;
  dragging: boolean;
}) {
  return [
    "group/folder @container/frow flex h-row items-center gap-2 w-full ps-2 pe-2 text-start pointer-coarse:h-auto pointer-coarse:min-h-touch",
    canDrag ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
    kit.hover,
    shaded ? kit.groupFill : "",
    dropTarget ? `${kit.selected} ${kit.ringFocus}` : "",
    dragging ? "opacity-40" : "",
  ].join(" ");
}
