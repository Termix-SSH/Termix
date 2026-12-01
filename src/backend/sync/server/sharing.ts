/**
 * Whether a user's writes can change what another user syncs: they own,
 * granted or receive a shared host, folder or credential (directly or
 * through a role). Those writes must wake every listener, not just theirs.
 */

import { and, eq, inArray, isNotNull, or } from "drizzle-orm";
import {
  credentialAccess,
  folderAccess,
  hostAccess,
  hosts,
  sshCredentials,
  userRoles,
} from "../../database/db/schema.js";
import { createCurrentRepositoryContext } from "../../database/repositories/factory.js";
import { markChanged, markUserChanged } from "./feed.js";

const CACHE_MS = 10_000;
const cache = new Map<string, { at: number; shared: boolean }>();

function db() {
  return createCurrentRepositoryContext().drizzle;
}

async function any(query: PromiseLike<unknown[]>): Promise<boolean> {
  return (await query).length > 0;
}

async function lookup(userId: string): Promise<boolean> {
  const d = db();
  const roleRows = await d
    .select({ roleId: userRoles.roleId })
    .from(userRoles)
    .where(eq(userRoles.userId, userId));
  const roleIds = roleRows.map((row) => row.roleId);
  const recipient = (table: typeof hostAccess | typeof credentialAccess) =>
    roleIds.length > 0
      ? or(eq(table.userId, userId), inArray(table.roleId, roleIds))
      : eq(table.userId, userId);

  const checks: PromiseLike<unknown[]>[] = [
    d
      .select({ id: hostAccess.id })
      .from(hostAccess)
      .where(or(recipient(hostAccess), eq(hostAccess.grantedBy, userId)))
      .limit(1),
    d
      .select({ id: hostAccess.id })
      .from(hostAccess)
      .innerJoin(hosts, eq(hosts.id, hostAccess.hostId))
      .where(eq(hosts.userId, userId))
      .limit(1),
    d
      .select({ id: credentialAccess.id })
      .from(credentialAccess)
      .where(
        or(recipient(credentialAccess), eq(credentialAccess.grantedBy, userId)),
      )
      .limit(1),
    d
      .select({ id: credentialAccess.id })
      .from(credentialAccess)
      .innerJoin(
        sshCredentials,
        eq(sshCredentials.id, credentialAccess.credentialId),
      )
      .where(eq(sshCredentials.userId, userId))
      .limit(1),
    d
      .select({ id: folderAccess.id })
      .from(folderAccess)
      .where(
        or(
          eq(folderAccess.ownerUserId, userId),
          eq(folderAccess.userId, userId),
          roleIds.length > 0
            ? and(
                isNotNull(folderAccess.roleId),
                inArray(folderAccess.roleId, roleIds),
              )
            : undefined,
        ),
      )
      .limit(1),
  ];
  for (const check of checks) {
    if (await any(check)) return true;
  }
  return false;
}

export async function sharesWithOthers(userId: string): Promise<boolean> {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.shared;
  const shared = await lookup(userId);
  cache.set(userId, { at: Date.now(), shared });
  return shared;
}

/** Share or role changes make cached answers stale. */
export function forgetSharing(): void {
  cache.clear();
}

/** A user wrote something: wake only them unless their data is shared. */
export async function markWrittenBy(userId: string): Promise<void> {
  let shared = true;
  try {
    shared = await sharesWithOthers(userId);
  } catch {
    // Unknown: wake everyone rather than leave a shared desktop stale.
  }
  if (shared) markChanged();
  else markUserChanged(userId);
}
