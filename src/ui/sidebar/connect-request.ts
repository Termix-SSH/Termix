import { soundSettings } from "@/types/rdp-sound";
import type { DesktopConnectRequest } from "@/types/desktop-bridge";
import type { TypedAddress } from "@/lib/typed-address";
import type { Host } from "@/types/ui-types";
import type { LinkedHostDraft } from "@/hosts/link/link-draft";
import type { HostActionDef } from "@/registry/host-contributions";
import { listHostProtocols, protocolPort } from "@/registry/host-protocols";

/** What the person turned on for one request. All off at first. */
export interface RequestChoices {
  clipboard: boolean;
  drives: boolean;
  printers: boolean;
  program: boolean;
}

export const NOTHING_ALLOWED: RequestChoices = {
  clipboard: false,
  drives: false,
  printers: false,
  program: false,
};

/** The fields Quick Connect shows for the protocol, like the gateway. */
function shownFields(request: DesktopConnectRequest): Record<string, string> {
  return {
    ...(request.sound ? { sound: request.sound } : {}),
    ...gatewayFields(request),
  };
}

function gatewayFields(request: DesktopConnectRequest): Record<string, string> {
  if (!request.gatewayHost) return {};
  return {
    "gateway-hostname": request.gatewayHost,
    ...(request.gatewayPort
      ? { "gateway-port": String(request.gatewayPort) }
      : {}),
  };
}

/**
 * The rest of an RDP request. Sharing is always said out loud, on or off,
 * because the server fills in the user's own defaults for what is missing.
 */
export function requestFields(
  request: DesktopConnectRequest,
  choices: RequestChoices,
): Record<string, string> {
  if (request.protocol !== "rdp") return {};
  return {
    "disable-copy": String(!choices.clipboard),
    "disable-paste": String(!choices.clipboard),
    "enable-drive": String(choices.drives),
    "enable-printing": String(choices.printers),
    ...(request.loadBalance
      ? { "load-balance-info": request.loadBalance }
      : {}),
    ...(choices.program && request.program
      ? {
          "remote-app": request.program,
          ...(request.programArgs
            ? { "remote-app-args": request.programArgs }
            : {}),
        }
      : {}),
    ...(choices.program && request.shell
      ? { "initial-program": request.shell }
      : {}),
  };
}

/** What the form starts with: a link or file, a typed address or nothing. */
export function startValues(
  request: DesktopConnectRequest | undefined,
  typed: TypedAddress | undefined,
) {
  if (request) {
    const { host, protocol, port, domain, username } = request;
    return {
      host,
      protocol: protocol as string,
      port: port ? String(port) : null,
      domain: domain ?? "",
      username: username ?? (protocol === "ssh" ? "root" : ""),
      fields: shownFields(request),
    };
  }
  return {
    host: typed?.ip ?? "",
    protocol: "ssh",
    port: String(typed?.port ?? 22) as string | null,
    domain: "",
    username: typed?.username ?? "root",
    fields: {} as Record<string, string>,
  };
}

const TAB_TYPE = { ssh: "terminal", rdp: "rdp", vnc: "vnc" } as const;

/** Where a saved host is for one protocol, and who signs in when known. */
function loginOf(host: Host, protocol: DesktopConnectRequest["protocol"]) {
  if (protocol === "ssh")
    return { port: host.port || 22, username: host.username };
  const def = listHostProtocols().find((item) => item.id === protocol);
  return {
    port: def && protocolPort(host.pluginSettings, def),
    username: host.protocolAuth?.[protocol]?.username,
  };
}

const bareAddress = (address = "") =>
  address
    .trim()
    .toLowerCase()
    .replace(/^\[(.*)\]$/, "$1");

/**
 * Saved hosts this could mean: the same address and port, and the same user
 * when both name one. With the tab that opens the same protocol.
 */
export function savedHostsFor(
  request: DesktopConnectRequest,
  hosts: Host[],
  actions: HostActionDef[],
): { host: Host; tabType: string }[] {
  const tabType = TAB_TYPE[request.protocol];
  const action = actions.find((item) => item.tabType === tabType);
  if (!action) return [];
  const standard = loginOf({} as Host, request.protocol).port;
  const matches = (host: Host) => {
    if (bareAddress(host.ip) !== bareAddress(request.host)) return false;
    const { port, username } = loginOf(host, request.protocol);
    if (port !== (request.port ?? standard)) return false;
    return !request.username || !username || username === request.username;
  };
  return hosts
    .filter((host) => matches(host) && action.when(host))
    .slice(0, 5)
    .map((host) => ({ host, tabType }));
}

/** The add host form filled in. Programs and sharing are not taken along. */
export function requestDraft(
  request: DesktopConnectRequest,
  typed: { host: string; port: string; username: string; domain: string },
): LinkedHostDraft {
  const guacamoleConfig = {
    ...gatewayFields(request),
    ...(request.sound ? soundSettings(request.sound) : {}),
    ...(request.loadBalance
      ? { "load-balance-info": request.loadBalance }
      : {}),
  };
  return {
    ip: typed.host.trim(),
    port: Number.parseInt(typed.port, 10) || undefined,
    username: typed.username || undefined,
    protocol: request.protocol,
    ...(typed.domain ? { loginFields: { domain: typed.domain } } : {}),
    ...(Object.keys(guacamoleConfig).length
      ? { protocolSettings: { guacamoleConfig } }
      : {}),
  };
}
