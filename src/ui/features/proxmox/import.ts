import type { ShellApi } from "@/app-api";
import { requestSources } from "@/hosts/sources/source-request";
import { PLUGIN_ID } from "./api";

/** The shared import screen, with this Proxmox host already picked. */
export function importGuests(
  openTab: ShellApi["openSingletonTab"],
  hostId?: number,
): void {
  requestSources({
    view: "add",
    type: PLUGIN_ID,
    ...(hostId ? { config: { hostId } } : {}),
  });
  openTab("hosts");
}
