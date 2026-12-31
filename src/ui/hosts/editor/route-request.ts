import {
  peekManageRequest,
  takeManageRequest,
  type ManageRequest,
} from "@/manage/manage-requests";
import type { Host } from "@/types/ui-types";

export interface RouteDeps {
  hosts: Host[];
  openHostTab: (
    host: Host,
    type: string,
    data?: Record<string, unknown>,
  ) => void;
  openPage: (type: string) => void;
}

/** The page that handles a request, for the ones a page claims itself. */
function pageFor(request: ManageRequest): string {
  switch (request.kind) {
    case "host":
      return "add-host";
    case "credential":
    case "credential-page":
      return "credentials";
    case "defaults":
      return "host-defaults";
    case "browse":
      return request.mode === "credentials"
        ? "credentials"
        : request.mode === "defaults"
          ? "host-defaults"
          : "hosts";
  }
}

/**
 * Opens what a parked add or edit request asks for. Editing a host opens
 * its own Edit host tab; the rest open a page that takes the request.
 */
export function routeManageRequest(deps: RouteDeps): void {
  const request = peekManageRequest();
  if (!request) return;
  if (request.kind === "host" && request.hostId !== null) {
    takeManageRequest((item) => item === request);
    const host = deps.hosts.find((item) => String(item.id) === request.hostId);
    if (host) deps.openHostTab(host, "host-edit");
    else deps.openPage("hosts");
    return;
  }
  if (request.kind === "browse" && request.mode === "hosts") {
    takeManageRequest((item) => item === request);
  }
  deps.openPage(pageFor(request));
}
