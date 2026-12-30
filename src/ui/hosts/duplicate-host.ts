import { toast } from "sonner";
import { updatePluginHostSettings } from "@/api/plugins-api";
import { createSSHHost } from "@/api/ssh-host-management-api";
import { hostsChanged } from "@/lib/change-events";
import { hostProtocolFlags } from "@/registry/host-protocols";
import type { SSHHostData } from "@/types";
import type { Host } from "@/types/ui-types";
import {
  buildHostEditorPayload,
  createHostEditorForm,
} from "./editor/host-form-data";

/**
 * What a copy of a host is saved as: everything the editor would send for it.
 * Saved passwords and keys never reach the browser, so a copy starts without
 * them.
 */
function copyPayload(host: Host, name: string): SSHHostData {
  const form = createHostEditorForm(host);
  // A key host without its key could not connect or be saved, so the copy asks
  // for a password. A secret manager reference is not a saved key and stays.
  const lostKey = form.authType === "key" && form.key === "existing_key";
  return {
    ...buildHostEditorPayload(
      lostKey ? { ...form, authType: "password", password: "" } : form,
      hostProtocolFlags(host),
    ),
    name,
  };
}

/** Plugin host settings live outside the host row. False when one failed. */
async function copyPluginSettings(host: Host, id: number): Promise<boolean> {
  let complete = true;
  // Secrets come back redacted, and sending the marker back is a no-op, so
  // they stay unset.
  for (const [pluginId, fields] of Object.entries(host.pluginSettings ?? {})) {
    if (!fields || Object.keys(fields).length === 0) continue;
    await updatePluginHostSettings(pluginId, id, fields).catch(() => {
      complete = false;
    });
  }
  return complete;
}

export async function duplicateHost(
  host: Host,
  t: (key: string, options?: Record<string, unknown>) => string,
) {
  try {
    const name = t("manage.hostCopyName", {
      name: host.name,
      // Saved, so no direction marks.
      interpolation: { escapeValue: false },
    });
    const created = await createSSHHost(copyPayload(host, name));
    const complete = await copyPluginSettings(host, Number(created.id));
    hostsChanged.notify();
    if (complete) toast.success(t("hosts.duplicatedHost", { name: host.name }));
    else toast.warning(t("hosts.duplicatedHostPartly", { name: host.name }));
  } catch {
    toast.error(t("hosts.failedToDuplicateHost"));
  }
}
