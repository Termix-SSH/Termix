import { enabledHostProtocols, protocolPort } from "@/registry/host-protocols";
import type { HostLink } from "@/types/host-link";
import type { Host } from "@/types/ui-types";

/**
 * What a link says about a host: where it is and who signs in, through SSH
 * when it has it, or its first other protocol. Never anything secret.
 */
export function hostLinkOf(host: Host): HostLink {
  const other =
    host.enableSsh === false ? enabledHostProtocols(host)[0] : undefined;
  return {
    name: host.name ?? "",
    address: host.ip,
    protocol: other?.id ?? "ssh",
    port: other ? protocolPort(host.pluginSettings, other) : host.port,
    username: other
      ? (host.protocolAuth?.[other.id]?.username ?? "")
      : (host.username ?? ""),
    tags: host.tags ?? [],
  };
}
