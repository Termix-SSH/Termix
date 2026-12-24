/**
 * The small view of a host the operations layer needs: enough to name it, test
 * an action's `when`, and notice it changed. No secret field is ever read here.
 */

import type { PluginManifest } from "../plugins/manifest.js";
import { getAllHostSettings } from "../plugins/settings.js";
import { createCurrentHostResolutionRepository } from "../database/repositories/factory.js";

export interface OperationHost {
  id: number;
  name: string;
  updatedAt: string | null;
  tags: string[];
  os: string | null;
  /** Only the setting keys some `when` asks about. */
  settings: Record<string, unknown>;
}

function splitTags(tags: string | null | undefined): string[] {
  return (tags ?? "")
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

/** The host settings a plugin's `when` rules read, by host and key. */
export async function whenSettings(
  manifest: PluginManifest,
  hostIds: number[],
): Promise<Map<number, Record<string, unknown>>> {
  const keys = new Set<string>();
  for (const action of manifest.contributes?.operations?.actions ?? []) {
    for (const key of Object.keys(action.when?.settings ?? {})) keys.add(key);
  }
  if (keys.size === 0) return new Map(hostIds.map((id) => [id, {}]));
  const all = await getAllHostSettings(manifest, hostIds);
  return new Map(
    [...all].map(([id, values]) => [
      id,
      Object.fromEntries([...keys].map((key) => [key, values[key]])),
    ]),
  );
}

/** A host with the settings its plugin's `when` rules read. */
export async function loadOperationHost(
  hostId: number,
  manifest: PluginManifest,
): Promise<OperationHost | null> {
  const repository = createCurrentHostResolutionRepository();
  const ownerId = await repository.findHostOwnerId(hostId);
  if (!ownerId) return null;
  const host = (await repository.findHostById(hostId, ownerId)) as {
    name: string | null;
    ip: string;
    tags: string | null;
    updatedAt?: string | null;
  } | null;
  if (!host) return null;
  return {
    id: hostId,
    name: host.name || host.ip,
    updatedAt: host.updatedAt ?? null,
    tags: splitTags(host.tags),
    os: null,
    settings: (await whenSettings(manifest, [hostId])).get(hostId) ?? {},
  };
}
