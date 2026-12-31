import { type Host, type SharePermissionLevel } from "@/types/ui-types";
import {
  SSH_AUTH_PROTOCOL,
  type AuthOverrideProtocol,
} from "@/types/auth-protocols";
import {
  listHostProtocols,
  protocolEnabled,
  type HostProtocolDef,
} from "@/registry/host-protocols";

const LEVEL_RANK: Record<SharePermissionLevel, number> = {
  connect: 1,
  view: 2,
  edit: 3,
  manage: 4,
};

type Shared = Pick<Host, "isShared" | "permissionLevel">;
export type Editable = Shared & Partial<Pick<Host, "lock">>;

function sharedLevelRank(host: Shared): number {
  return LEVEL_RANK[host.permissionLevel ?? "connect"] ?? 1;
}

/** Your own host, or one shared with you at this level or higher. */
export function shareAllows(
  host: Shared,
  level: SharePermissionLevel,
): boolean {
  return !host.isShared || sharedLevelRank(host) >= LEVEL_RANK[level];
}

/** A plugin manages this host, so it is read only for everyone. */
function isLockedHost(host: Editable): boolean {
  return !!host.lock;
}

export function canEditHost(host: Editable): boolean {
  if (isLockedHost(host)) return false;
  return shareAllows(host, "edit");
}

/** The editor opens read only for a managed host. */
export function canOpenHostEditor(host: Editable): boolean {
  return canEditHost(host) || isLockedHost(host);
}

/** Pins and order are the owner's, on a managed host too. */
export function canArrangeHost(host: Host): boolean {
  return !host.isShared;
}

/** Only the owner says which folder or parent a host is in. */
export function canMoveHost(host: Host): boolean {
  return !host.isShared && !isLockedHost(host);
}

export function canShareHost(host: Host): boolean {
  if (isLockedHost(host)) return false;
  return shareAllows(host, "manage");
}

export function canDeleteHost(host: Host): boolean {
  return !host.isShared && !isLockedHost(host);
}

/** SSH, then every protocol a running plugin registered. */
export function authOverrideProtocols(
  list: HostProtocolDef[] = listHostProtocols(),
): AuthOverrideProtocol[] {
  return [SSH_AUTH_PROTOCOL, ...list.map((protocol) => protocol.id)];
}

/** How a protocol is named in the override menu and dialog. */
export function authProtocolLabel(
  protocol: AuthOverrideProtocol,
  t: (key: string) => string,
  list: HostProtocolDef[] = listHostProtocols(),
): string {
  if (protocol === SSH_AUTH_PROTOCOL) return "SSH";
  const def = list.find((entry) => entry.id === protocol);
  return def ? t(def.titleKey) : protocol;
}

export function canOverrideHostAuth(
  host: Host,
  protocol: AuthOverrideProtocol,
): boolean {
  if (!host.isShared) return false;
  if (protocol === SSH_AUTH_PROTOCOL) return !!host.enableSsh;
  // Other protocols are switched on in their plugin's host settings.
  const plugin = listHostProtocols().find((entry) => entry.id === protocol);
  return !!plugin && protocolEnabled(host.pluginSettings, plugin);
}
