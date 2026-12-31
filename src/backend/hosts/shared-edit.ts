/**
 * What someone may point another person's host or login at. Hops and vault
 * references on it work as its owner, so an edit can only use what the editor
 * could reach, or what the owner already put there.
 */

import { createCurrentHostResolutionRepository } from "../database/repositories/factory.js";
import { PermissionManager } from "../rbac/permission-manager.js";
import { isSecretReference } from "./external-secrets.js";

export const OWNER_REFERENCE_ERROR =
  "Only the owner can point a login at something in a vault";

type Row = Record<string, unknown>;

/** Whether an edit puts a vault reference where there was a different value. */
export function addsSecretReference(
  next: Row,
  stored: Row | null | undefined,
  fields: readonly string[],
): boolean {
  return fields.some(
    (field) =>
      isSecretReference(next[field]) && next[field] !== stored?.[field],
  );
}

function jumpIds(value: unknown): number[] {
  if (typeof value !== "string" || !value) return [];
  try {
    const list: unknown = JSON.parse(value);
    if (!Array.isArray(list)) return [];
    return list.map((jump) => Number((jump as Row | null)?.hostId));
  } catch {
    return [];
  }
}

async function canUseAll(userId: string, hostIds: number[]): Promise<boolean> {
  for (const id of hostIds) {
    const access = await PermissionManager.getInstance().canAccessHost(
      userId,
      id,
      "connect",
    );
    if (!access.hasAccess) return false;
  }
  return true;
}

/** Whether the owner's jump hosts would lead somewhere else after this. */
function movesHost(columns: Row, stored: Row | null): boolean {
  return (["ip", "port"] as const).some(
    (field) =>
      columns[field] !== undefined && columns[field] !== stored?.[field],
  );
}

/** Why a shared editor may not save these columns, or null. */
export async function sharedEditRefusal(
  userId: string,
  ownerId: string,
  hostId: number,
  columns: Row,
): Promise<string | null> {
  const stored = (await createCurrentHostResolutionRepository().findHostById(
    hostId,
    ownerId,
  )) as Row | null;

  const sameProxy =
    columns.socks5Host === undefined ||
    ((columns.socks5Host ?? null) === (stored?.socks5Host ?? null) &&
      Number(columns.socks5Port) === Number(stored?.socks5Port));
  if (
    addsSecretReference(columns, stored, ["username"]) ||
    addsSecretReference(columns, sameProxy ? stored : null, [
      "socks5Username",
      "socks5Password",
    ])
  ) {
    return OWNER_REFERENCE_ERROR;
  }

  const known = jumpIds(stored?.jumpHosts);
  const next =
    columns.jumpHosts === undefined ? known : jumpIds(columns.jumpHosts);
  const added = next.filter((id) => !known.includes(id));
  if (!(await canUseAll(userId, added))) return "A jump host is not available";
  if (movesHost(columns, stored) && !(await canUseAll(userId, next))) {
    return "Only the owner can change the address of a host behind a jump host you have no access to";
  }
  return null;
}
