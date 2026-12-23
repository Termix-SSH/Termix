/** The server keys saved on hosts: list, forget, import and export. */
import { createHash } from "crypto";
import { logAudit, getAuditUsername } from "../audit/audit-logger.js";
import {
  createCurrentHostResolutionRepository,
  createCurrentRbacAccessRepository,
  createCurrentRoleRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import { pluginEvents, TOPICS } from "../plugins/events.js";
import { PermissionManager } from "../rbac/permission-manager.js";
import { sshPortOf } from "./defaults/core-columns.js";
import { parseSharedSource } from "./host-normalizers.js";
import { clearHostKeyMismatch } from "./host-key-verifier.js";
import {
  matchKnownHosts,
  parseKnownHosts,
  writeKnownHosts,
  keyBlobType,
  isValidPublicKey,
  type KnownHostEntry,
  type SkipReason,
} from "./known-hosts-file.js";
import { hostLock } from "./locks.js";
import { buildSSHAlgorithms } from "./ssh-algorithms.js";

export interface KnownHostRow {
  hostId: number;
  name: string;
  address: string;
  port: number;
  keyType: string;
  fingerprint: string;
  firstSeen: string | null;
  changedAt: string | null;
  changedCount: number;
  trustedBy: string | null;
  canForget: boolean;
  exportable: boolean;
}

export interface KnownHostImportRow {
  hostId: number;
  name: string;
  address: string;
  port: number;
  status: "new" | "same" | "conflict";
  keyType: string;
  fingerprint: string;
  storedKeyType: string | null;
  storedFingerprint: string | null;
  canImport: boolean;
}

export interface KnownHostImportPreview {
  rows: KnownHostImportRow[];
  skipped: Array<{ line: number; reason: SkipReason }>;
  unmatched: number;
  truncated: boolean;
  /** Hosts whose saved key a @revoked line in the file names. */
  revokedHosts: string[];
}

export interface KnownHostsActor {
  userId: string;
  ipAddress?: string;
  userAgent?: string;
}

interface VisibleHost {
  id: number;
  name: string;
  address: string;
  port: number;
  ssh: boolean;
  editable: boolean;
  key: string | null;
  keyType: string | null;
  firstSeen: string | null;
  changedAt: string | null;
  changedCount: number;
  trustedBy: string | null;
}

export function sha256Fingerprint(keyHex: string): string {
  if (keyHex.length % 2 || !/^[0-9a-f]+$/i.test(keyHex)) return keyHex;
  const digest = createHash("sha256")
    .update(Buffer.from(keyHex, "hex"))
    .digest("base64");
  return `SHA256:${digest.replace(/=+$/, "")}`;
}

function isExportable(keyHex: string): boolean {
  const blob = Buffer.from(keyHex, "hex");
  const type = keyBlobType(blob);
  return !!type && isValidPublicKey(type, blob);
}

async function visibleHosts(userId: string): Promise<VisibleHost[]> {
  const roleIds = await createCurrentRoleRepository().listUserRoleIds(userId);
  const access =
    await createCurrentRbacAccessRepository().listVisibleHostAccessEntries(
      userId,
      roleIds,
      new Date().toISOString(),
    );
  const rows =
    await createCurrentHostResolutionRepository().listHostRowsForAccessList(
      userId,
      access,
    );
  const mayEdit = await PermissionManager.getInstance().hasPermission(
    userId,
    "hosts.edit",
  );

  return rows.map((row) => {
    const level = row.permissionLevel as string | undefined;
    const port = Number(sshPortOf(row) ?? 22);
    return {
      id: row.id as number,
      name: (row.name as string) || `${row.ip}:${port}`,
      address: String(row.ip ?? ""),
      port,
      ssh: !!row.enableSsh,
      // A linked desktop's shared copy is managed on the server.
      editable:
        mayEdit &&
        !parseSharedSource(row.sharedSource) &&
        (!row.isShared || level === "edit" || level === "manage"),
      key: (row.hostKeyFingerprint as string | null) || null,
      keyType: (row.hostKeyType as string | null) ?? null,
      firstSeen: (row.hostKeyFirstSeen as string | null) ?? null,
      changedAt: (row.hostKeyChangedAt as string | null) ?? null,
      changedCount: Number(row.hostKeyChangedCount ?? 0),
      trustedBy: (row.hostKeyTrustedBy as string | null) ?? null,
    };
  });
}

export async function listKnownHosts(userId: string): Promise<KnownHostRow[]> {
  const hosts = (await visibleHosts(userId)).filter((host) => host.key);
  const users = await createCurrentUserRepository().listByIds(
    hosts.map((host) => host.trustedBy).filter((id): id is string => !!id),
  );
  const names = new Map(users.map((user) => [user.id, user.username]));

  return hosts.map((host) => ({
    hostId: host.id,
    name: host.name,
    address: host.address,
    port: host.port,
    keyType: host.keyType ?? "unknown",
    fingerprint: sha256Fingerprint(host.key!),
    firstSeen: host.firstSeen,
    changedAt: host.changedAt,
    changedCount: host.changedCount,
    trustedBy: (host.trustedBy && names.get(host.trustedBy)) || null,
    canForget: host.editable && !hostLock(host.id),
    exportable: isExportable(host.key!),
  }));
}

async function audit(
  actor: KnownHostsActor,
  action: string,
  host: VisibleHost,
  details: Record<string, string>,
): Promise<void> {
  await logAudit({
    userId: actor.userId,
    username: await getAuditUsername(actor.userId),
    action,
    resourceType: "host",
    resourceId: String(host.id),
    resourceName: host.name,
    details: JSON.stringify(details),
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
    success: true,
  });
}

export type ForgetRefusal = "not_found" | "forbidden" | "locked";

export async function forgetHostKeys(
  actor: KnownHostsActor,
  hostIds: number[],
): Promise<{
  forgotten: number[];
  refused: Array<{ hostId: number; reason: ForgetRefusal }>;
}> {
  const byId = new Map(
    (await visibleHosts(actor.userId)).map((host) => [host.id, host]),
  );
  const forgotten: number[] = [];
  const refused: Array<{ hostId: number; reason: ForgetRefusal }> = [];

  for (const hostId of new Set(hostIds)) {
    const host = byId.get(hostId);
    if (!host?.key) {
      refused.push({ hostId, reason: "not_found" });
      continue;
    }
    const access = await PermissionManager.getInstance().canAccessHost(
      actor.userId,
      hostId,
      "edit",
    );
    if (!host.editable || !access.hasAccess) {
      refused.push({ hostId, reason: "forbidden" });
      continue;
    }
    if (hostLock(hostId)) {
      refused.push({ hostId, reason: "locked" });
      continue;
    }
    await createCurrentHostResolutionRepository().clearHostKey(hostId);
    clearHostKeyMismatch(hostId);
    pluginEvents.emit(TOPICS.hostKeyUpdated, { hostId });
    await audit(actor, "host_key_forgotten", host, {
      fingerprint: sha256Fingerprint(host.key),
    });
    forgotten.push(hostId);
  }
  return { forgotten, refused };
}

/** The key Termix would be offered first, when a file has several. */
function preferred(entries: KnownHostEntry[]): KnownHostEntry {
  const order: string[] = (
    buildSSHAlgorithms(true).serverHostKey as string[]
  ).map((name) => (name.startsWith("rsa-sha2-") ? "ssh-rsa" : name));
  const rank = (entry: KnownHostEntry) => {
    const index = order.indexOf(entry.keyType);
    return index === -1 ? order.length : index;
  };
  return [...entries].sort((a, b) => rank(a) - rank(b))[0];
}

async function readImport(userId: string, content: string) {
  const parsed = parseKnownHosts(content);
  const hosts = await visibleHosts(userId);
  const match = await matchKnownHosts(
    parsed.entries.filter((entry) => !parsed.revoked.has(entry.keyHex)),
    hosts.filter((host) => host.ssh && host.address),
  );

  const chosen = hosts.flatMap((host) => {
    const entries = match.byTarget.get(host.id);
    if (!entries) return [];
    const same = entries.find((entry) => entry.keyHex === host.key);
    const entry = same ?? preferred(entries);
    const status: KnownHostImportRow["status"] = same
      ? "same"
      : host.key
        ? "conflict"
        : "new";
    return [{ host, entry, status }];
  });
  return { parsed, hosts, match, chosen };
}

export async function previewKnownHostsImport(
  userId: string,
  content: string,
): Promise<KnownHostImportPreview> {
  const { parsed, hosts, match, chosen } = await readImport(userId, content);
  return {
    rows: chosen.map(({ host, entry, status }) => ({
      hostId: host.id,
      name: host.name,
      address: host.address,
      port: host.port,
      status,
      keyType: entry.keyType,
      fingerprint: sha256Fingerprint(entry.keyHex),
      storedKeyType: host.key ? host.keyType : null,
      storedFingerprint: host.key ? sha256Fingerprint(host.key) : null,
      canImport: status !== "same" && host.editable && !hostLock(host.id),
    })),
    skipped: parsed.skipped.slice(0, 200),
    unmatched: match.unmatched,
    truncated: match.truncated,
    revokedHosts: hosts
      .filter((host) => host.key && parsed.revoked.has(host.key))
      .map((host) => host.name),
  };
}

/** New keys are saved; a different key only for the hosts in `replace`. */
export async function applyKnownHostsImport(
  actor: KnownHostsActor,
  content: string,
  replace: number[],
): Promise<{ added: number; replaced: number; kept: number }> {
  const { chosen } = await readImport(actor.userId, content);
  const ticked = new Set(replace);
  const repository = createCurrentHostResolutionRepository();
  const result = { added: 0, replaced: 0, kept: 0 };

  for (const { host, entry, status } of chosen) {
    if (status === "same") continue;
    const access = await PermissionManager.getInstance().canAccessHost(
      actor.userId,
      host.id,
      "edit",
    );
    if (
      (status === "conflict" && !ticked.has(host.id)) ||
      !host.editable ||
      !access.hasAccess ||
      hostLock(host.id)
    ) {
      result.kept++;
      continue;
    }
    if (status === "new") {
      await repository.storeHostKey(
        host.id,
        entry.keyHex,
        entry.keyType,
        "sha256",
        actor.userId,
      );
      result.added++;
    } else {
      await repository.updateHostKey(
        host.id,
        entry.keyHex,
        entry.keyType,
        "sha256",
        host.changedCount,
        actor.userId,
      );
      result.replaced++;
    }
    clearHostKeyMismatch(host.id);
    pluginEvents.emit(TOPICS.hostKeyUpdated, { hostId: host.id });
    await audit(actor, "host_key_imported", host, {
      fingerprint: sha256Fingerprint(entry.keyHex),
      ...(host.key ? { previous: sha256Fingerprint(host.key) } : {}),
    });
  }
  return result;
}

export async function exportKnownHosts(
  userId: string,
): Promise<{ content: string; missing: number }> {
  const hosts = (await visibleHosts(userId)).filter((host) => host.key);
  const exportable = hosts.filter((host) => isExportable(host.key!));
  return {
    content: writeKnownHosts(
      exportable.map((host) => ({
        address: host.address,
        port: host.port,
        keyHex: host.key!,
      })),
    ),
    missing: hosts.length - exportable.length,
  };
}
