import type { SSHHostWithStatus } from "@/api/types";
import type { Host, Credential } from "@/types/ui-types";

type RawSSHHost = SSHHostWithStatus & {
  hasPassword?: boolean;
  hasKey?: boolean;
  hasKeyPassword?: boolean;
  hasSudoPassword?: boolean;
  secretRefs?: Host["secretRefs"];
  parentHostId?: number | string | null;
};
type HostJumpHost = NonNullable<Host["jumpHosts"]>[number];
type RawCredential = {
  isShared?: boolean;
  ownerUsername?: string | null;
  permissionLevel?: "use" | "manage";
  id: number | string;
  name: string;
  username?: string | null;
  authType?: string;
  hasPassword?: boolean;
  hasKeyPassword?: boolean;
  description?: string | null;
  folder?: string | null;
  tags?: string[];
  publicKey?: string | null;
  pin?: boolean | null;
  sortOrder?: number | null;
  certPublicKey?: string | null;
  secretRefs?: Credential["secretRefs"];
  createdAt?: string | null;
  secretChangedAt?: string | null;
  secretReminder?: string | null;
  editVersion?: unknown;
};

function parseJson<T>(v: unknown): T | undefined {
  if (!v) return undefined;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return undefined;
    }
  }
  return v as T;
}

/** The sign in the host has saved, and which secrets the server holds. */
function loginOf(h: RawSSHHost) {
  return {
    authType: h.authType,
    shareSshAuth: h.shareSshAuth ?? false,
    password: h.password,
    hasPassword: !!h.hasPassword || !!h.password,
    hasKey: !!h.hasKey || !!(typeof h.key === "string" && h.key),
    hasKeyPassword: !!h.hasKeyPassword || !!h.keyPassword,
    key: typeof h.key === "string" ? h.key : undefined,
    keyPassword: h.keyPassword,
    keyType: h.keyType,
    credentialId: h.credentialId != null ? String(h.credentialId) : undefined,
    overrideCredentialUsername: h.overrideCredentialUsername ?? false,
    hasSudoPassword: !!h.hasSudoPassword,
    secretRefs: h.secretRefs,
    forceKeyboardInteractive: h.forceKeyboardInteractive ?? false,
  };
}

/** How the host is reached, with the JSON columns read. */
function routeOf(h: RawSSHHost) {
  return {
    connectionOrigin: h.connectionOrigin ?? null,
    localOnly: !!h.localOnly,
    jumpHosts: (parseJson<HostJumpHost[]>(h.jumpHosts) ?? []).map((j) => ({
      hostId: String(j.hostId ?? j.hostid ?? j),
    })),
    portKnockSequence:
      parseJson<Host["portKnockSequence"]>(h.portKnockSequence) ?? [],
    terminalConfig: parseJson(h.terminalConfig) as Host["terminalConfig"],
    sshOptions: parseJson(h.sshOptions) as Host["sshOptions"],
    useSocks5: h.useSocks5,
    socks5Host: h.socks5Host,
    socks5Port: h.socks5Port,
    socks5Username: h.socks5Username,
    socks5Password: h.socks5Password,
    socks5ProxyChain:
      parseJson<Host["socks5ProxyChain"]>(h.socks5ProxyChain) ?? [],
  };
}

/** A recipient's own sign ins on a shared host, ids as the form holds them. */
function authOverridesOf(h: RawSSHHost): Host["authOverrides"] {
  if (!h.authOverrides) return undefined;
  return Object.fromEntries(
    Object.entries(h.authOverrides).flatMap(([protocol, state]) => {
      if (!state) return [];
      const credentialId =
        state.credentialId != null ? String(state.credentialId) : undefined;
      return [[protocol, { ...state, credentialId }]];
    }),
  );
}

function sharingOf(h: RawSSHHost) {
  return {
    isShared: h.isShared ?? false,
    sharedCopy: !!h.sharedCopy,
    authOverrides: authOverridesOf(h),
    permissionLevel: h.permissionLevel,
    sharedExpiresAt: h.sharedExpiresAt,
    ownerUsername: h.ownerUsername,
  };
}

export function sshHostToHost(raw: SSHHostWithStatus): Host {
  const h = raw as RawSSHHost;
  const isSshHost = h.connectionType === "ssh" || !h.connectionType;
  return {
    id: String(h.id),
    name: h.name,
    username: h.username,
    ip: h.ip,
    port: h.port,
    folder: h.folder ?? "",
    parentHostId: h.parentHostId != null ? String(h.parentHostId) : null,
    online: h.status === "online",
    status: h.status,
    cpu: null,
    ram: null,
    lastAccess: "",
    tags: h.tags ?? [],
    syncId: h.syncId ?? null,
    notes: h.notes,
    customFields: h.customFields ?? [],
    icon: h.icon,
    color: h.color,
    pin: h.pin ?? false,
    careful: !!h.careful,
    sortOrder: h.sortOrder ?? null,
    ...(h.lock ? { lock: h.lock } : {}),
    enableSsh: h.enableSsh ?? isSshHost,
    sshPort: h.sshPort ?? (isSshHost ? h.port : 22),
    protocolAuth: h.protocolAuth ?? {},
    pluginSettings: h.pluginSettings ?? {},
    defaultOverrides: h.defaultOverrides ?? null,
    statusCheckEnabled: h.statusCheckEnabled !== false,
    statusCheckInterval: h.statusCheckInterval ?? null,
    ...loginOf(h),
    ...routeOf(h),
    ...sharingOf(h),
  };
}

export function mapCredentials(res: unknown): Credential[] {
  const arr = Array.isArray(res) ? res : [];
  return (arr as RawCredential[]).map((c) => ({
    id: String(c.id),
    name: c.name,
    username: c.username ?? "",
    type: c.authType === "key" ? "key" : "password",
    hasPassword: c.hasPassword,
    hasKeyPassword: c.hasKeyPassword,
    description: c.description ?? "",
    folder: c.folder ?? "",
    tags: c.tags ?? [],
    publicKey: c.publicKey ?? undefined,
    pin: c.pin ?? false,
    sortOrder: c.sortOrder ?? null,
    certPublicKey: c.certPublicKey ?? undefined,
    secretRefs: c.secretRefs,
    createdAt: c.createdAt ?? null,
    secretChangedAt: c.secretChangedAt ?? null,
    secretReminder: c.secretReminder ?? null,
    isShared: c.isShared ?? false,
    ownerUsername: c.ownerUsername ?? null,
    permissionLevel: c.permissionLevel,
    editVersion: c.editVersion,
  }));
}
