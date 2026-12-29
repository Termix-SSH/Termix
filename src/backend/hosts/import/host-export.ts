import {
  createCurrentCredentialRepository,
  createCurrentHostResolutionRepository,
} from "../../database/repositories/factory.js";
import { hostTerminalExport } from "../host-normalizers.js";
import { loadHostPluginSettings } from "../host-plugin-settings.js";
import { toPortableLogins } from "../protocol-auth/protocol-auth.js";
import { listProtocolLoginsForHosts } from "../protocol-auth/logins.js";
import { findHostProtocol } from "../protocol-auth/registry.js";
import { resolveHostCredentials } from "../resolve-host-credentials.js";
import {
  canRevealCredential,
  findUsableCredentials,
} from "../usable-credential.js";
import { parseCustomFields } from "../../../types/custom-fields.js";

/**
 * A share export leaves out every secret and credential link, the same as
 * it does for SSH.
 */
function shareableLogins(
  logins: ReturnType<typeof toPortableLogins>,
  shareMode: boolean,
): ReturnType<typeof toPortableLogins> {
  if (!shareMode) return logins;
  const out: ReturnType<typeof toPortableLogins> = {};
  for (const [protocol, login] of Object.entries(logins)) {
    const declared = findHostProtocol(protocol);
    const secret = new Set(
      (declared?.credentialFields ?? [])
        .filter((field) => field.secret)
        .map((field) => field.key),
    );
    out[protocol] = {
      authType: login.authType === "credential" ? "direct" : login.authType,
      credentialId: null,
      username: login.username,
      password: null,
      fields: Object.fromEntries(
        Object.entries(login.fields).filter(
          ([key]) => declared && !secret.has(key),
        ),
      ),
    };
  }
  return out;
}

type Row = Record<string, unknown>;
type UsableCredentials = Awaited<ReturnType<typeof findUsableCredentials>>;

/** One host as the Termix JSON export carries it. */
async function exportRow(
  host: Row,
  userId: string,
  shareMode: boolean,
  pluginSettings: Awaited<ReturnType<typeof loadHostPluginSettings>>,
  protocolLogins: Awaited<ReturnType<typeof listProtocolLoginsForHosts>>,
  credentials: UsableCredentials,
): Promise<{ data: Row; isRemoteDesktop: boolean; resolved: Row }> {
  const unresolvable =
    shareMode ||
    (!!host.credentialId && !credentials.has(Number(host.credentialId)));
  const resolvedHost = unresolvable
    ? host
    : (await resolveHostCredentials(host, userId, { credentials })) || host;
  const connectionType = (resolvedHost.connectionType as string) || "ssh";
  const isRemoteDesktop = connectionType !== "ssh";

  const base = {
    exportId: resolvedHost.id,
    connectionType,
    enableSsh: resolvedHost.enableSsh,
    name: resolvedHost.name,
    ip: resolvedHost.ip,
    port: resolvedHost.port,
    username: resolvedHost.username,
    password: shareMode ? null : resolvedHost.password || null,
    folder: resolvedHost.folder,
    // Export ids, like jumpHosts: import maps it back to the new parent.
    parentHostId: resolvedHost.parentHostId ?? null,
    tags:
      typeof resolvedHost.tags === "string"
        ? resolvedHost.tags.split(",").filter(Boolean)
        : resolvedHost.tags || [],
    pin: !!resolvedHost.pin,
    careful: !!resolvedHost.careful,
    statusCheckEnabled: resolvedHost.statusCheckEnabled,
    statusCheckInterval: resolvedHost.statusCheckInterval,
    notes: resolvedHost.notes || null,
    customFields: parseCustomFields(resolvedHost.customFields),
    color: resolvedHost.color || null,
    icon: resolvedHost.icon || null,
    // Every plugin's host settings, secrets redacted, for import to hand back.
    pluginSettings: pluginSettings.get(host.id as number) ?? {},
    // Each plugin protocol's login, secrets included like the SSH ones.
    protocolAuth: shareableLogins(
      toPortableLogins(protocolLogins.get(host.id as number) ?? []),
      shareMode,
    ),
  };

  if (isRemoteDesktop) {
    return {
      data: { ...base, sshPort: resolvedHost.sshPort },
      isRemoteDesktop,
      resolved: resolvedHost,
    };
  }

  const terminal = hostTerminalExport(resolvedHost);
  const data = {
    ...base,
    authType: resolvedHost.authType,
    key: shareMode ? null : resolvedHost.key || null,
    keyPassword: shareMode ? null : resolvedHost.keyPassword || null,
    keyType: resolvedHost.keyType || null,
    credentialId: resolvedHost.credentialId || null,
    overrideCredentialUsername: !!resolvedHost.overrideCredentialUsername,
    sudoPassword: shareMode ? null : resolvedHost.sudoPassword || null,
    jumpHosts: resolvedHost.jumpHosts
      ? JSON.parse(resolvedHost.jumpHosts as string)
      : null,
    terminalConfig: terminal.terminalConfig ?? null,
    sshOptions: terminal.sshOptions,
    forceKeyboardInteractive: resolvedHost.forceKeyboardInteractive === "true",
    useSocks5: !!resolvedHost.useSocks5,
    socks5Host: resolvedHost.socks5Host || null,
    socks5Port: resolvedHost.socks5Port || null,
    socks5Username: resolvedHost.socks5Username || null,
    socks5Password: shareMode ? null : resolvedHost.socks5Password || null,
    socks5ProxyChain: resolvedHost.socks5ProxyChain
      ? (() => {
          const parsed = JSON.parse(resolvedHost.socks5ProxyChain as string);
          if (!shareMode || !Array.isArray(parsed)) return parsed;
          return parsed.map((node: unknown) => {
            if (node && typeof node === "object" && !Array.isArray(node)) {
              const { password: _pw, ...rest } = node as Record<
                string,
                unknown
              >;
              return rest;
            }
            return node;
          });
        })()
      : null,
    portKnockSequence: resolvedHost.portKnockSequence
      ? JSON.parse(resolvedHost.portKnockSequence as string)
      : null,
  };
  return { data, isRemoteDesktop, resolved: resolvedHost };
}

interface HostExport {
  hosts: Row[];
  /** Share mode only. */
  version?: string;
  exportedAt?: string;
  credentials?: Row[];
}

/**
 * All of the user's own hosts. Without shareMode credentials are decrypted and
 * embedded. With it every secret is left out and credential logins point at a
 * scrubbed credentials list by alias.
 */
export async function exportAllHosts(
  userId: string,
  shareMode: boolean,
  hostIds?: number[],
): Promise<HostExport> {
  const owned =
    await createCurrentHostResolutionRepository().findHostsByUserId(userId);
  const wanted = hostIds ? new Set(hostIds) : null;
  const allHosts = wanted
    ? owned.filter((host) => wanted.has(host.id as number))
    : owned;
  const ids = allHosts.map((host) => host.id as number);
  const settings = await loadHostPluginSettings(ids);
  const logins =
    ids.length > 0 ? await listProtocolLoginsForHosts(ids, userId) : new Map();

  const credentials = shareMode
    ? (new Map() as UsableCredentials)
    : await findUsableCredentials(
        allHosts.flatMap((host) => host.credentialId ?? []),
        userId,
      );
  // A credential shared at use level is exported by reference only.
  for (const [id, credential] of credentials) {
    if (credential.userId === userId) continue;
    if (!(await canRevealCredential(id, userId))) credentials.delete(id);
  }

  const hosts: Row[] = [];
  const usedCredentialIds = new Set<number>();

  for (const host of allHosts) {
    const { data, isRemoteDesktop, resolved } = await exportRow(
      host as unknown as Row,
      userId,
      shareMode,
      settings,
      logins,
      credentials,
    );
    if (
      shareMode &&
      !isRemoteDesktop &&
      resolved.authType === "credential" &&
      resolved.credentialId
    ) {
      usedCredentialIds.add(resolved.credentialId as number);
    }
    hosts.push(data);
  }

  if (!shareMode) return { hosts };

  const exported: Row[] = [];
  if (usedCredentialIds.size > 0) {
    const owned =
      await createCurrentCredentialRepository().listDecryptedByUserId(userId);
    const byId = new Map(
      owned.map((credential) => [credential.id, credential]),
    );

    for (const host of hosts) {
      const credentialId = host.credentialId as number | null;
      if (!credentialId) continue;
      const credential = byId.get(credentialId);
      if (!credential) continue;

      host.credentialAlias = credential.name;

      if (!exported.some((entry) => entry.alias === credential.name)) {
        exported.push({
          alias: credential.name,
          name: credential.name,
          description: credential.description || null,
          folder: credential.folder || null,
          tags:
            typeof credential.tags === "string"
              ? credential.tags.split(",").filter(Boolean)
              : [],
          authType: credential.authType,
          username: credential.username || null,
          keyType: credential.keyType || null,
        });
      }
    }
  }

  for (const host of hosts) delete host.credentialId;

  return {
    version: "1",
    exportedAt: new Date().toISOString(),
    credentials: exported,
    hosts,
  };
}
