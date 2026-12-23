import type { DesktopConnectRequest } from "@/types/desktop-bridge";
import type { Host } from "@/types/ui-types";
import type { LinkedHostDraft } from "@/hosts/link/link-draft";
import type { HostActionDef } from "./host-contributions";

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
export function shownFields(
  request: DesktopConnectRequest,
): Record<string, string> {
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

const TAB_TYPE = { ssh: "terminal", rdp: "rdp", vnc: "vnc" } as const;

/** Saved hosts at this address, with the tab that opens the same protocol. */
export function savedHostsFor(
  request: DesktopConnectRequest,
  hosts: Host[],
  actions: HostActionDef[],
): { host: Host; tabType: string }[] {
  const tabType = TAB_TYPE[request.protocol];
  const action = actions.find((item) => item.tabType === tabType);
  if (!action) return [];
  const address = request.host.toLowerCase();
  return hosts
    .filter(
      (host) => host.ip?.trim().toLowerCase() === address && action.when(host),
    )
    .slice(0, 5)
    .map((host) => ({ host, tabType }));
}

/** The add host form filled in. Programs and sharing are not taken along. */
export function requestDraft(
  request: DesktopConnectRequest,
  typed: { host: string; port: string; username: string; domain: string },
): LinkedHostDraft {
  const guacamoleConfig = {
    ...shownFields(request),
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
