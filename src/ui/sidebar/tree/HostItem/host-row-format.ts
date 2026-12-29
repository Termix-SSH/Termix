import { copyToClipboard } from "@/lib/clipboard";
import {
  passwordCopyProtocol,
  enabledHostProtocols,
} from "@/registry/host-protocols";
import { type Host } from "@/types/ui-types";
import {
  defaultHostRowFields,
  type HostRowFields,
} from "@/types/host-sidebar-preferences";

export function statusCheckEnabled(host: Host): boolean {
  return host.statusCheckEnabled !== false;
}

export function buildStatusTooltip(
  host: Host,
  status: "online" | "offline" | "unknown",
  t: (key: string) => string = (k) => k,
  checksOff = false,
): string {
  if (checksOff || !statusCheckEnabled(host)) {
    return t("hosts.status.monitoringDisabled");
  }
  const statusLabel =
    status === "online"
      ? t("hosts.status.online")
      : status === "offline"
        ? t("hosts.status.offline")
        : t("hosts.status.checking");
  const protocols: string[] = [];
  if (host.enableSsh) protocols.push("SSH");
  for (const protocol of enabledHostProtocols(host)) {
    protocols.push(t(protocol.titleKey));
  }
  if (protocols.length === 0) return statusLabel;
  return `${protocols.join(", ")}: ${statusLabel}`;
}

export async function writeClipboardText(
  value: string,
  options?: { secret?: boolean },
): Promise<void> {
  if (!(await copyToClipboard(value, options))) throw new Error("copy failed");
}

export function canCopyHostPassword(host: Host): boolean {
  if (host.enableSsh === false) return !!passwordCopyProtocol(host);
  return (
    host.authType === "password" ||
    host.authType === "credential" ||
    !!host.hasPassword ||
    !!host.password
  );
}

export function canCopyHostSudoPassword(host: Host): boolean {
  return !!host.hasSudoPassword || !!host.sudoPassword;
}

export const DOUBLE_CLICK_WINDOW_MS = 250;

export const DEFAULT_ROW_FIELDS = defaultHostRowFields();

export function formatHostAddress(
  host: Pick<Host, "username" | "ip" | "port"> &
    Partial<Pick<Host, "enableSsh" | "pluginSettings" | "protocolAuth">>,
  fields: Pick<HostRowFields, "showUsername" | "showPort">,
): string {
  const protocol =
    host.enableSsh === false ? enabledHostProtocols(host)[0] : undefined;
  const username =
    host.enableSsh === false
      ? protocol
        ? host.protocolAuth?.[protocol.id]?.username
        : undefined
      : host.username;
  const user = fields.showUsername && username ? `${username}@` : "";
  const port = fields.showPort && host.port ? `:${host.port}` : "";
  return `${user}${host.ip}${port}`;
}

/** Per-density spacing and optional detail rows. */
export const HOST_ITEM_DENSITY_TOKENS = {
  comfortable: {
    rowPadding: "ps-2 pe-2 py-2",
    nameTextSize: "text-normal",
    showAddressRow: true,
    showResourceRow: true,
  },
  compact: {
    rowPadding: "ps-2 pe-1 py-1",
    nameTextSize: "text-small",
    showAddressRow: false,
    showResourceRow: false,
  },
} as const;
