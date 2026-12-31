import { enabledHostProtocols } from "@/registry/host-protocols";
import type { HostGroupKey } from "@/types/host-sidebar-preferences";
import type { Host, HostFolder } from "@/types/ui-types";
import { isFolder } from "../tree/visible-rows";
import type { AuthOf } from "./host-filters";

function topHosts(folder: HostFolder): Host[] {
  return folder.children.flatMap((child) =>
    isFolder(child) ? topHosts(child) : [child],
  );
}

function hostGroupNames(
  host: Host,
  key: HostGroupKey,
  authOf: AuthOf,
): string[] {
  switch (key) {
    case "tag":
      return host.tags?.length ? host.tags : ["__none__"];
    case "status":
      return [host.online ? "online" : "offline"];
    case "protocol": {
      const protocols = enabledHostProtocols(host).map((p) => p.id);
      if (host.enableSsh) protocols.unshift("ssh");
      return protocols.length > 0 ? protocols : ["__none__"];
    }
    case "auth":
      return [authOf(host) || "none"];
    default:
      return ["__none__"];
  }
}

/**
 * The tree with its folders swapped for groups. Sub hosts stay under their
 * parent. A host with two tags or protocols is in both groups.
 */
export function groupHosts(
  tree: HostFolder,
  key: HostGroupKey,
  labelFor: (key: HostGroupKey, group: string) => string,
  authOf: AuthOf,
): HostFolder {
  if (key === "folder") return tree;
  const groups = new Map<string, Host[]>();
  for (const host of topHosts(tree)) {
    for (const name of hostGroupNames(host, key, authOf)) {
      const members = groups.get(name);
      if (members) members.push(host);
      else groups.set(name, [host]);
    }
  }
  const children = [...groups.entries()]
    .sort((a, b) => labelFor(key, a[0]).localeCompare(labelFor(key, b[0])))
    .map(([group, members]) => ({
      name: labelFor(key, group),
      path: `__group__:${key}:${group}`,
      children: members,
    }));
  return { name: "root", children };
}
