import type { Host } from "@/types/ui-types";
import type { SSHHost } from "@/types";

/** The shell's Host in the SSHHost shape the connection surfaces take. */
export function hostToSSHHost(h: Host): SSHHost {
  const id = parseInt(h.id, 10);
  return {
    id,
    // An unsaved host keeps its own id so its sessions stay apart.
    ...(Number.isNaN(id) ? { quickConnectId: h.id } : {}),
    name: h.name,
    ip: h.ip,
    port: h.port,
    username: h.username,
    folder: h.folder ?? "",
    tags: h.tags ?? [],
    pin: h.pin ?? false,
    authType: h.authType,
    password: h.password,
    hasPassword: h.hasPassword,
    key: h.key,
    keyPassword: h.keyPassword,
    hasKey: h.hasKey,
    hasKeyPassword: h.hasKeyPassword,
    keyType: h.keyType,
    credentialId: h.credentialId ? parseInt(h.credentialId, 10) : undefined,
    terminalConfig: h.terminalConfig,
    sshOptions: h.sshOptions,
    hasSudoPassword: h.hasSudoPassword,
    pluginSettings: h.pluginSettings ?? {},
    connectionType: "ssh",
    enableSsh: h.enableSsh,
    connectionOrigin: h.connectionOrigin ?? null,
    isShared: h.isShared ?? false,
    permissionLevel: h.permissionLevel,
    // Carries the host's identity to a delegated backend. Without it the
    // remote side resolves our local row id against its own table.
    syncId: h.syncId ?? null,
    // A Quick Connect login for FTP, WebDAV or SMB; never saved.
    quickConnectLogin: h.quickConnectLogin,
    createdAt: "",
    updatedAt: "",
  } as unknown as SSHHost;
}
