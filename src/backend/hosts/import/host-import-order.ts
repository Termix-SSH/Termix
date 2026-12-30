import { normalizeImportedHost } from "../host-normalizers.js";

function jumpHostId(value: unknown): unknown {
  return typeof value === "string" && /^\d+$/.test(value)
    ? Number(value)
    : value;
}

export function prepareHostImports(
  input: Record<string, unknown>[],
  /** Ids rows may jump through without having a row of their own. */
  known?: Map<unknown, number>,
) {
  const hosts = input.map((value, index) => ({
    host: normalizeImportedHost(value),
    /** The row as sent, to tell what the file says nothing about. */
    sent: value,
    index,
    exportId: value.exportId ?? value.id,
  }));
  const byId = new Map<unknown, (typeof hosts)[number]>();
  for (const entry of hosts) {
    if (entry.exportId === undefined) continue;
    if (!Number.isSafeInteger(entry.exportId) || Number(entry.exportId) <= 0)
      throw new Error(`Host ${entry.index + 1}: invalid exportId`);
    if (byId.has(entry.exportId))
      throw new Error(`Duplicate exported host ID: ${entry.exportId}`);
    byId.set(entry.exportId, entry);
  }
  const ordered: typeof hosts = [];
  const visiting = new Set<number>();
  const visited = new Set<number>();
  const visit = (entry: (typeof hosts)[number]) => {
    if (visited.has(entry.index)) return;
    if (visiting.has(entry.index))
      throw new Error("Jump-host dependency cycle in import");
    visiting.add(entry.index);
    // A parent outside the export (a partial one) just isn't nested on import.
    const parent = byId.get(jumpHostId(entry.host.parentHostId));
    if (parent) visit(parent);
    const jumps = entry.host.jumpHosts ?? [];
    if (!Array.isArray(jumps))
      throw new Error(`Host ${entry.index + 1}: jumpHosts must be an array`);
    for (const jump of jumps) {
      const dependency = byId.get(jumpHostId(jump?.hostId));
      if (!dependency && known?.has(jumpHostId(jump?.hostId))) continue;
      if (!dependency)
        throw new Error(
          `Host ${entry.index + 1}: jump host ${jump?.hostId} is missing from the export. Re-export and include all jump hosts.`,
        );
      visit(dependency);
    }
    visiting.delete(entry.index);
    visited.add(entry.index);
    ordered.push(entry);
  };
  hosts.forEach(visit);
  return ordered;
}

export function remapImportedJumpHosts(
  jumps: unknown,
  importedIds: Map<unknown, number>,
) {
  if (!Array.isArray(jumps)) return null;
  return jumps.map((jump) => {
    const hostId = importedIds.get(jumpHostId(jump.hostId));
    if (hostId === undefined)
      throw new Error(`Jump host ${jump.hostId} failed to import`);
    return { hostId };
  });
}

/**
 * The new id of an exported parent host. Undefined when the row names no
 * parent that was imported, so the host keeps its current placement.
 */
export function remapImportedParentHost(
  parentHostId: unknown,
  importedIds: Map<unknown, number>,
): number | null | undefined {
  if (parentHostId === null) return null;
  if (parentHostId === undefined) return undefined;
  return importedIds.get(jumpHostId(parentHostId));
}
