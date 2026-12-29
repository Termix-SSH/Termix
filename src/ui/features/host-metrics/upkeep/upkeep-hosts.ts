import type { PluginHostRecord } from "@/app-api";

type UpkeepHost = Pick<
  PluginHostRecord,
  "enableSsh" | "isShared" | "permissionLevel"
>;

/** Edit access, like on the server. A host kept in a config file counts too. */
export function canMaintain(host: UpkeepHost | null | undefined): boolean {
  if (!host?.enableSsh) return false;
  return (
    !host.isShared ||
    host.permissionLevel === "edit" ||
    host.permissionLevel === "manage"
  );
}
