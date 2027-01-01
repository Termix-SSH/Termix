/**
 * What someone may change on another person's host or login. The owner's and
 * other people's logins go wherever the host points, so only the owner can
 * change that. Vault references on it work as its owner, so an edit can only
 * keep what the owner already put there.
 */

import { createCurrentHostResolutionRepository } from "../database/repositories/factory.js";
import { sshPortOf } from "./defaults/core-columns.js";
import { isSecretReference } from "./external-secrets.js";

export const OWNER_REFERENCE_ERROR =
  "Only the owner can point a login at something in a vault";
const OWNER_ADDRESS_ERROR =
  "Only the owner can change where a shared host connects";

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

const ROUTE_FIELDS = [
  "sshPort",
  "jumpHosts",
  "useSocks5",
  "socks5Host",
  "socks5Port",
  "socks5Username",
  "socks5Password",
  "socks5ProxyChain",
] as const;

/** An editor's client may leave these out, which keeps the stored value. */
export function keepUnsentRoute(hostData: Row, columns: Row): void {
  for (const field of ROUTE_FIELDS) {
    if (hostData[field] === undefined) delete columns[field];
  }
}

function list(value: unknown): Row[] {
  if (typeof value !== "string" || !value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.map((item) => (item ?? {}) as Row)
      : [];
  } catch {
    return [];
  }
}

/** Everything that decides which server a host's logins are sent to. */
function routeOf(row: Row): string {
  const chain = list(row.socks5ProxyChain);
  const single = row.socks5Host
    ? [{ host: row.socks5Host, port: row.socks5Port } as Row]
    : [];
  return JSON.stringify([
    row.ip ?? null,
    Number(row.port),
    Number(sshPortOf(row) ?? 22),
    list(row.jumpHosts).map((jump) => Number(jump.hostId)),
    !!row.useSocks5,
    (chain.length ? chain : single).map((hop) => [
      hop.type ?? "socks5",
      hop.host,
      Number(hop.port),
    ]),
  ]);
}

function changesRoute(columns: Row, stored: Row): boolean {
  const sent = Object.entries(columns).filter(
    ([, value]) => value !== undefined,
  );
  return (
    routeOf({ ...stored, ...Object.fromEntries(sent) }) !== routeOf(stored)
  );
}

/** Why a shared editor may not save these columns, or null. */
export async function sharedEditRefusal(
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

  return changesRoute(columns, stored ?? {}) ? OWNER_ADDRESS_ERROR : null;
}
