import { toast } from "sonner";
import type { PluginHostRecord, TermixApp } from "@/app-api";
import { resolveConnectionOrigin } from "@/lib/connection-origin";
import { isElectron } from "@/lib/electron";
import { resolveRemoteHostId } from "@/lib/remote-server-api";

/** Forgets the saved sign-in, so the next connection asks for a new one. */
export async function signOut(
  app: TermixApp,
  host: PluginHostRecord,
): Promise<void> {
  try {
    const origin = await resolveConnectionOrigin(host);
    const id =
      isElectron() && origin === "remote"
        ? await resolveRemoteHostId(host.syncId)
        : Number(host.id);
    if (id === null) throw new Error("The host is not on the linked server");
    await app.apiFor(origin).delete(`/token/${id}`);
    toast.success(app.t("signOut.done", { name: host.name }));
  } catch {
    toast.error(app.t("signOut.failed"));
  }
}
