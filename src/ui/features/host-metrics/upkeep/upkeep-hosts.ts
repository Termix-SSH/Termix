import type { PluginHostRecord } from "@/app-api";
import { shareAllows } from "@/hosts/editor/host-permissions";

type UpkeepHost = Pick<
  PluginHostRecord,
  "enableSsh" | "isShared" | "permissionLevel"
>;

/** Edit access, like on the server. A host kept in a config file counts too. */
export function canMaintain(host: UpkeepHost | null | undefined): boolean {
  return !!host?.enableSsh && shareAllows(host, "edit");
}
