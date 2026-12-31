/**
 * Which guest a host is, kept in its proxmoxConfig setting the way the
 * plugin wrote it, so hosts imported by 26.12 are found again.
 */

import type { PluginHostRecord } from "../../plugins/sdk/backend.js";
import type { SourceClaim } from "../../hosts/sources/types.js";
import type { Guest, GuestType } from "./pvesh.js";

export interface GuestLink {
  source: "proxmox";
  sourceHostId: number;
  /**
   * The Proxmox host's sync id. Its numeric id differs between a server and
   * a linked desktop.
   */
  sourceSyncId?: string | null;
  /** So another node of the same cluster finds it. */
  clusterName?: string | null;
  node: string;
  vmid: number;
  type: GuestType;
  /** The user made this host before it was matched. */
  linked?: boolean;
  /** The node host 26.12 put the guest under. */
  nestedUnder?: number;
}

export function asObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value !== "string") return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function guestLinkOf(proxmoxConfig: unknown): GuestLink | null {
  const link = asObject(asObject(proxmoxConfig).source);
  if (
    link.source !== "proxmox" ||
    typeof link.sourceHostId !== "number" ||
    typeof link.node !== "string" ||
    typeof link.vmid !== "number" ||
    (link.type !== "qemu" && link.type !== "lxc")
  ) {
    return null;
  }
  return link as unknown as GuestLink;
}

/**
 * VM ids are unique across a cluster, so the node is left out: a guest that
 * moves to another node stays the same host.
 */
export function machineId(guest: Pick<Guest, "type" | "vmid">): string {
  return `${guest.type}:${guest.vmid}`;
}

export function guestTags(guest: Pick<Guest, "type" | "vmid" | "node">) {
  return [
    "proxmox",
    guest.type,
    guest.node,
    `${guest.type === "lxc" ? "ct" : "vm"}-${guest.vmid}`,
  ];
}

export interface ProxmoxPlace {
  hostId: number;
  syncId: string | null;
  clusterName: string | null;
}

/** True when a host's guest runs on this node or on its cluster. */
export function isFrom(link: GuestLink, place: ProxmoxPlace): boolean {
  return (
    link.sourceHostId === place.hostId ||
    (!!place.syncId && link.sourceSyncId === place.syncId) ||
    (!!place.clusterName && link.clusterName === place.clusterName)
  );
}

export function claimOf(
  host: Pick<PluginHostRecord, "pluginSettings">,
  place: ProxmoxPlace,
): SourceClaim | null {
  const link = guestLinkOf(host.pluginSettings.proxmoxConfig);
  if (!link || !isFrom(link, place)) return null;
  return {
    machineId: machineId(link),
    tags: guestTags(link),
    parentHostId: link.nestedUnder ?? null,
    linked: link.linked === true,
  };
}
