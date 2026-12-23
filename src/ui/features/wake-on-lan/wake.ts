import { toast } from "sonner";
import type { PluginHostRecord, TermixApp } from "@/app-api";
import { resolveConnectionOrigin } from "@/lib/connection-origin";
import { isElectron } from "@/lib/electron";
import { resolveRemoteHostId } from "@/lib/remote-server-api";
import {
  PLUGIN_ID,
  readWakeSettings,
} from "../../../types/wake-on-lan/host-settings";

type WakeApp = Pick<TermixApp, "apiFor" | "t">;

let app: WakeApp | null = null;
let allowed = false;

/** Set in activate, cleared when the feature stops. */
export function setWakeApp(next: WakeApp | null, mayWake = false): void {
  app = next;
  allowed = mayWake;
}

/** Whether Wake shows for the host: it has a MAC address and the user may. */
export function canWake(
  host: { pluginSettings?: unknown } | null | undefined,
): boolean {
  if (!app || !allowed || !host) return false;
  const all = host.pluginSettings as
    Record<string, Record<string, unknown>> | null | undefined;
  return readWakeSettings(all?.[PLUGIN_ID]).macAddress !== "";
}

const PREFIX = `features.${PLUGIN_ID}.`;

/** Sends the packet. The job in the bottom bar says whether the host came up. */
export async function wakeHost(
  host: Pick<
    PluginHostRecord,
    "id" | "name" | "syncId" | "connectionOrigin"
  > & {
    ip?: string;
  },
): Promise<void> {
  const current = app;
  if (!current) return;
  try {
    const origin = await resolveConnectionOrigin(host);
    const id =
      isElectron() && origin === "remote"
        ? await resolveRemoteHostId(host.syncId)
        : Number(host.id);
    if (id === null) throw new Error("The host is not on the linked server");
    await current.apiFor(origin).post(`/host/${id}/wake`);
    toast.success(current.t("sending", { name: host.name || host.ip }));
  } catch (error) {
    const key = (error as { response?: { data?: { key?: unknown } } })?.response
      ?.data?.key;
    toast.error(
      current.t(
        typeof key === "string" && key.startsWith(PREFIX)
          ? key.slice(PREFIX.length)
          : "errors.failed",
      ),
    );
  }
}
