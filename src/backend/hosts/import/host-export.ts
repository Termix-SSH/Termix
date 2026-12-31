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
import { isRecord, parseArray } from "../../utils/values.js";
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

const listOrNull = (value: unknown) => (value ? parseArray(value) : null);

function withoutProxyPassword(node: unknown): unknown {
  if (!isRecord(node)) return node;
  const { password: _password, ...rest } = node;
  return rest;
}

/** What only an SSH host has. `secret` is null for a share export. */
function sshFields(
  host: Row,
  shareMode: boolean,
  secret: (value: unknown) => unknown,
): Row {
  const terminal = hostTerminalExport(host);
  const proxies = listOrNull(host.socks5ProxyChain);
  return {
    authType: host.authType,
    key: secret(host.key),
    keyPassword: secret(host.keyPassword),
    keyType: host.keyType || null,
    credentialId: host.credentialId || null,
    overrideCredentialUsername: !!host.overrideCredentialUsername,
    sudoPassword: secret(host.sudoPassword),
    jumpHosts: listOrNull(host.jumpHosts),
    terminalConfig: terminal.terminalConfig ?? null,
    sshOptions: terminal.sshOptions,
    forceKeyboardInteractive: host.forceKeyboardInteractive === "true",
    useSocks5: !!host.useSocks5,
    socks5Host: host.socks5Host || null,
    socks5Port: host.socks5Port || null,
    socks5Username: host.socks5Username || null,
    socks5Password: secret(host.socks5Password),
    socks5ProxyChain: shareMode
      ? (proxies?.map(withoutProxyPassword) ?? null)
      : proxies,
    portKnockSequence: listOrNull(host.portKnockSequence),
  };
}

/**
 * The saved logins the protocols of a host point at, by name and with what
 * they hold. A login's number means nothing on another server.
 */
function namedLogins(
  logins: ReturnType<typeof toPortableLogins>,
  names: Map<number, string>,
  credentials: UsableCredentials,
): Row {
  const out: Row = {};
  for (const [protocol, login] of Object.entries(logins)) {
    const id = Number(login.credentialId);
    const alias = login.authType === "credential" ? names.get(id) : undefined;
    const credential = credentials.get(id);
    out[protocol] =
      alias === undefined
        ? login
        : {
            ...login,
            credentialAlias: alias,
            username: credential?.username || login.username,
            password: credential?.password || login.password,
          };
  }
  return out;
}

/** One host as the Termix JSON export carries it. */
async function exportRow(
  stored: Row,
  userId: string,
  shareMode: boolean,
  pluginSettings: Awaited<ReturnType<typeof loadHostPluginSettings>>,
  protocolLogins: Awaited<ReturnType<typeof listProtocolLoginsForHosts>>,
  credentials: UsableCredentials,
  names: Map<number, string>,
): Promise<{ data: Row; isRemoteDesktop: boolean; resolved: Row }> {
  const unresolvable =
    shareMode ||
    (!!stored.credentialId && !credentials.has(Number(stored.credentialId)));
  const host = unresolvable
    ? stored
    : await resolveHostCredentials(stored, userId, { credentials });
  const connectionType = (host.connectionType as string) || "ssh";
  const isRemoteDesktop = connectionType !== "ssh";
  const secret = (value: unknown) => (shareMode ? null : value || null);
  const id = stored.id as number;
  const logins = toPortableLogins(protocolLogins.get(id) ?? []);
  const alias = names.get(Number(stored.credentialId));

  const data = {
    exportId: host.id,
    connectionType,
    enableSsh: host.enableSsh,
    name: host.name,
    ip: host.ip,
    port: host.port,
    username: host.username,
    password: secret(host.password),
    folder: host.folder,
    // Export ids, like jumpHosts: import maps it back to the new parent.
    parentHostId: host.parentHostId ?? null,
    tags:
      typeof host.tags === "string"
        ? host.tags.split(",").filter(Boolean)
        : host.tags || [],
    pin: !!host.pin,
    careful: !!host.careful,
    statusCheckEnabled: host.statusCheckEnabled,
    statusCheckInterval: host.statusCheckInterval,
    notes: host.notes || null,
    customFields: parseCustomFields(host.customFields),
    color: host.color || null,
    icon: host.icon || null,
    // Every plugin's host settings, secrets redacted, for import to hand back.
    pluginSettings: pluginSettings.get(id) ?? {},
    // Each plugin protocol's login, secrets included like the SSH ones.
    protocolAuth: shareMode
      ? shareableLogins(logins, shareMode)
      : namedLogins(logins, names, credentials),
    ...(isRemoteDesktop
      ? { sshPort: host.sshPort }
      : sshFields(host, shareMode, secret)),
    ...(!isRemoteDesktop &&
    alias !== undefined &&
    host.authType === "credential"
      ? { credentialAlias: alias }
      : {}),
  };
  return { data, isRemoteDesktop, resolved: host };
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
        [
          ...allHosts.flatMap((host) => host.credentialId ?? []),
          ...[...logins.values()].flat().flatMap((l) => l.credentialId ?? []),
        ],
        userId,
      );
  const names = new Map(
    [...credentials].map(([id, credential]) => [id, String(credential.name)]),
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
      names,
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
