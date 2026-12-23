/** Matching what a scan found to saved hosts, and adding the rest. */

import { createCurrentHostRepository } from "../../database/repositories/factory.js";
import { applyFolderAccessRules } from "../../rbac/folder-access-inheritance.js";
import { logAudit, getAuditUsername } from "../../audit/audit-logger.js";
import { runAsActor } from "../../plugins/actor.js";
import { sshLogger } from "../../logging/logger.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { loadHostPluginSettings } from "../host-plugin-settings.js";
import { createHostWrites } from "../host-writes.js";
import type { PluginHostCreateInput } from "../../plugins/sdk/backend.js";
import type { ScanAddResult, ScanRow } from "../../../types/host-scan.js";
import type { FoundRow } from "./runs.js";

const RDP_PORT = 3389;
const VNC_PORT = 5900;

const key = (address: string, port: number) =>
  `${address.trim().toLowerCase()}:${port}`;

/** Every address and port the user's own hosts connect to. */
async function savedEndpoints(
  userId: string,
): Promise<Map<string, { id: number; name: string }>> {
  const hosts =
    await createCurrentHostRepository().listDecryptedByUserId(userId);
  const settings = await loadHostPluginSettings(hosts.map((host) => host.id));
  const saved = new Map<string, { id: number; name: string }>();
  for (const host of hosts) {
    const desktop = settings.get(host.id)?.["remote-desktop"] ?? {};
    const ports = [host.sshPort, host.port];
    if (desktop.enableRdp) ports.push(Number(desktop.rdpPort) || RDP_PORT);
    if (desktop.enableVnc) ports.push(Number(desktop.vncPort) || VNC_PORT);
    for (const port of ports) {
      if (!port) continue;
      saved.set(key(host.ip, port), {
        id: host.id,
        name: host.name || host.ip,
      });
    }
  }
  return saved;
}

/** The found machines, each with the host it already is. */
export async function scanRows(
  userId: string,
  found: Iterable<FoundRow>,
): Promise<ScanRow[]> {
  const rows = [...found];
  if (!rows.length) return [];
  const saved = await savedEndpoints(userId);
  return rows
    .map((row) => {
      let match: ScanRow["saved"] = null;
      for (const { port } of row.ports) {
        match ??= saved.get(key(row.address, port)) ?? null;
        if (row.name) match ??= saved.get(key(row.name, port)) ?? null;
      }
      return { ...row, saved: match };
    })
    .sort((a, b) =>
      a.address.localeCompare(b.address, undefined, { numeric: true }),
    );
}

interface AddOptions {
  folder: string;
  tags: string[];
  credentialId: number | null;
  credentialUsername: string | null;
  username: string;
}

/** The host for a found machine, or null when it speaks nothing Termix does. */
export function hostFromRow(
  row: FoundRow,
  options: AddOptions,
): PluginHostCreateInput | null {
  // The usual port first, when a machine answers on more than one.
  const portOf = (protocol: string, usual: number) => {
    const ports = row.ports.filter((port) => port.protocol === protocol);
    return (ports.find((port) => port.port === usual) ?? ports[0])?.port;
  };
  const ssh = portOf("ssh", 22);
  const rdp = portOf("rdp", RDP_PORT);
  const vnc = portOf("vnc", VNC_PORT);
  if (!ssh && !rdp && !vnc) return null;

  const desktop: Record<string, unknown> = {};
  if (rdp) Object.assign(desktop, { enableRdp: true, rdpPort: rdp });
  if (vnc) Object.assign(desktop, { enableVnc: true, vncPort: vnc });
  const shared = {
    name: row.name ?? row.address,
    ip: row.address,
    tags: options.tags,
    folder: options.folder,
    ...(rdp || vnc ? { pluginSettings: { "remote-desktop": desktop } } : {}),
  };
  if (!ssh) {
    return {
      ...shared,
      port: rdp ?? vnc,
      username: "",
      connectionType: rdp ? "rdp" : "vnc",
      enableSsh: false,
      authType: "password",
    } as PluginHostCreateInput;
  }
  const credential = options.credentialId;
  return {
    ...shared,
    port: ssh,
    sshPort: ssh,
    // Without a name of its own the host uses the credential's.
    username:
      options.username ||
      (credential ? (options.credentialUsername ?? "") : "root"),
    connectionType: "ssh",
    enableSsh: true,
    authType: credential ? "credential" : "none",
    credentialId: credential,
    overrideCredentialUsername: Boolean(credential && options.username),
  } as PluginHostCreateInput;
}

/** Adds the picked machines that are not a host yet. */
export async function addFoundHosts(
  userId: string,
  rows: Array<FoundRow & Pick<ScanRow, "saved">>,
  options: AddOptions,
): Promise<ScanAddResult> {
  const username = await getAuditUsername(userId);
  const writes = createHostWrites({
    id: "network-scan",
    audit: (_action, details, outcome) =>
      logAudit({
        userId,
        username,
        action: "create_host",
        resourceType: "host",
        resourceName: details,
        success: outcome.success,
        errorMessage: outcome.errorMessage,
      }),
  });
  const result: ScanAddResult = { added: 0, skipped: 0, failed: 0 };
  await runAsActor(userId, "asUser", async () => {
    for (const row of rows) {
      const input = row.saved ? null : hostFromRow(row, options);
      if (!input) {
        result.skipped++;
        continue;
      }
      try {
        const host = await writes.create(input);
        await applyFolderAccessRules(host.id, userId, options.folder).catch(
          () => {},
        );
        result.added++;
      } catch (error) {
        result.failed++;
        sshLogger.warn("A scanned host could not be added", {
          operation: "network_scan_add",
          userId,
          error: getErrorMessage(error),
        });
      }
    }
  });
  return result;
}
