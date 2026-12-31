import type { PluginHostRecord } from "@/app-api";
import { listHostProtocols } from "@/registry/host-protocols";

/** Both host shapes the shell holds: its own list and the API's. */
type ShellHost = Omit<
  Partial<PluginHostRecord>,
  "id" | "port" | "parentHostId"
> & {
  id: string | number;
  port: number;
  parentHostId?: string | number | null;
};

/**
 * The shell's host as the SDK types it. Copied field by field, so a core
 * field reaches plugins only once it is part of PluginHostRecord.
 */
export function toHostRecord(host: ShellHost): PluginHostRecord {
  return {
    id: String(host.id),
    name: host.name ?? "",
    ip: host.ip ?? "",
    port: host.port,
    username: host.username,
    folder: host.folder,
    tags: host.tags,
    pin: host.pin,
    notes: host.notes,
    customFields: host.customFields,
    syncId: host.syncId,
    parentHostId: host.parentHostId == null ? null : String(host.parentHostId),
    authType: host.authType,
    credentialId: host.credentialId,
    overrideCredentialUsername: host.overrideCredentialUsername,
    hasPassword: host.hasPassword,
    hasSudoPassword: host.hasSudoPassword,
    connectionType: host.connectionType,
    connectionOrigin: host.connectionOrigin,
    enableSsh: host.enableSsh,
    sshPort: host.sshPort,
    jumpHosts: host.jumpHosts?.map((jump) => ({ hostId: jump.hostId })),
    statusCheckEnabled: host.statusCheckEnabled,
    statusCheckInterval: host.statusCheckInterval,
    sshOptions: host.sshOptions,
    pluginSettings: host.pluginSettings,
    protocolAuth: host.protocolAuth,
    quickConnectLogin: host.quickConnectLogin,
    quickConnectSavable: host.quickConnectSavable,
    instanceId: host.instanceId,
    status: host.status,
    online: host.online,
    isShared: host.isShared,
    permissionLevel: host.permissionLevel,
    sharedExpiresAt: host.sharedExpiresAt,
    ownerUsername: host.ownerUsername,
    authOverrides: host.authOverrides,
    sharedCopy: host.sharedCopy,
    localOnly: host.localOnly,
  };
}

/** The host as one plugin sees it: only that plugin's settings. */
export function toPluginHostRecord(
  host: ShellHost,
  pluginId: string | null,
): PluginHostRecord {
  const record = toHostRecord(host);
  const own = pluginId ? host.pluginSettings?.[pluginId] : undefined;
  record.pluginSettings = own && pluginId ? { [pluginId]: own } : {};
  // A quick connect login is only for the plugin whose protocol it opens.
  const login = record.quickConnectLogin as { protocol?: unknown } | undefined;
  if (login) {
    const owner = listHostProtocols().find(
      (entry) => entry.id === login.protocol,
    )?.pluginId;
    if (!pluginId || owner !== pluginId) delete record.quickConnectLogin;
  }
  return record;
}
