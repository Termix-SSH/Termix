/**
 * The list actions on many of a person's own hosts: move, pin, tag, color,
 * switch a feature on or off and hand settings back to the defaults.
 */

import {
  getAuditUsername,
  logAudit,
  type getRequestMeta,
} from "../audit/audit-logger.js";
import { createCurrentHostRepository } from "../database/repositories/factory.js";
import { splitDefaultKey } from "../../types/host-defaults.js";
import { isRecord } from "../utils/values.js";
import { BulkEditInputError } from "./bulk-edit.js";
import {
  changeHostOverrides,
  type OverrideChange,
} from "./defaults/overrides.js";
import { recompute } from "./defaults/recompute.js";
import { followHostWrite } from "./follow-host-write.js";
import { normalizeHostLookFields } from "./host-normalizers.js";
import { validateParentHostId } from "./host-parent-validation.js";
import { setHostPluginEnabled } from "./host-plugin-settings.js";
import { assertHostsUnlocked } from "./locks.js";
import { notifyStatsHostUpdated } from "./routes/host-request.js";

const MAX_HOSTS = 1000;
/** Changes only the list shows, so nothing that polls a host cares. */
const LOOKS = new Set(["pin", "addTags", "color"]);

interface BulkUpdate {
  hostIds: number[];
  updates: Record<string, unknown>;
  addTags: string[] | null;
}

export function readAddTags(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 50) {
    return null;
  }
  const tags: string[] = [];
  for (const raw of value) {
    if (typeof raw !== "string") return null;
    const tag = raw.trim();
    if (!tag || tag.length > 100 || tag.includes(",")) return null;
    if (!tags.includes(tag)) tags.push(tag);
  }
  return tags;
}

/** A resetDefaults body as an override change, or null when there is none. */
export function readDefaultsReset(raw: unknown): OverrideChange | null {
  if (!isRecord(raw)) return null;
  const strings = (value: unknown) =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  const change: OverrideChange = {
    inheritAll: raw.all === true,
    inheritNamespaces: strings(raw.namespaces),
    inherit: strings(raw.keys).map(splitDefaultKey),
  };
  return change.inheritAll ||
    change.inheritNamespaces!.length > 0 ||
    change.inherit!.length > 0
    ? change
    : null;
}

export function readBulkUpdate(body: unknown): BulkUpdate {
  const { hostIds, updates } = isRecord(body) ? body : {};
  if (!Array.isArray(hostIds) || hostIds.length === 0) {
    throw new BulkEditInputError(
      "hostIds array is required and must not be empty",
    );
  }
  if (hostIds.length > MAX_HOSTS) {
    throw new BulkEditInputError(
      `Maximum ${MAX_HOSTS} hosts allowed per bulk update`,
    );
  }
  const ids = [...new Set(hostIds.map(Number))];
  if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new BulkEditInputError("hostIds must be host ids");
  }
  if (!isRecord(updates) || Object.keys(updates).length === 0) {
    throw new BulkEditInputError(
      "updates object is required and must contain at least one field",
    );
  }
  const addTags =
    updates.addTags === undefined ? null : readAddTags(updates.addTags);
  if (updates.addTags !== undefined && !addTags) {
    throw new BulkEditInputError(
      "addTags must be up to 50 non-empty tags of at most 100 characters",
    );
  }
  return { hostIds: ids, updates, addTags };
}

/** A host is in a folder or under another host, so one clears the other. */
async function placement(
  userId: string,
  hostIds: number[],
  { folder, parentHostId }: Record<string, unknown>,
): Promise<{ folder?: string | null; parentHostId?: number | null }> {
  if (parentHostId !== undefined && parentHostId !== null) {
    const parent = Number(parentHostId);
    const problem = Number.isInteger(parent)
      ? await validateParentHostId(userId, hostIds, parent)
      : "Invalid parent host";
    if (problem) throw new BulkEditInputError(problem);
    return { parentHostId: parent, folder: null };
  }
  if (typeof folder === "string") {
    return { folder: folder || null, parentHostId: null };
  }
  return parentHostId === null ? { parentHostId: null } : {};
}

/** Adds the tags to each host, with one write for hosts that end up the same. */
async function tagHosts(
  userId: string,
  hosts: { id: number; tags: string | null }[],
  addTags: string[],
): Promise<void> {
  const byTags = new Map<string, number[]>();
  for (const host of hosts) {
    const current = (host.tags ?? "").split(",").filter(Boolean);
    const merged = [...new Set([...current, ...addTags])];
    if (merged.length === current.length) continue;
    const tags = merged.join(",");
    byTags.set(tags, [...(byTags.get(tags) ?? []), host.id]);
  }
  for (const [tags, ids] of byTags) {
    await createCurrentHostRepository().updateManyForUser(userId, ids, {
      tags,
    });
  }
}

/** Turns each feature's own host switch, and says which could not be. */
async function switchPlugins(
  userId: string,
  hostIds: number[],
  switches: unknown,
): Promise<string[]> {
  const errors: string[] = [];
  if (!isRecord(switches)) return errors;
  for (const [pluginId, enabled] of Object.entries(switches)) {
    if (typeof enabled !== "boolean") continue;
    const result = await setHostPluginEnabled(
      pluginId,
      hostIds,
      enabled,
      userId,
    );
    if (result === "missing") {
      errors.push(`Plugin ${pluginId} has no host switch`);
    } else if (result === "forbidden") {
      errors.push(`You may not change the ${pluginId} host switch`);
    }
  }
  return errors;
}

/** Null when none of the hosts is the user's. */
export async function applyBulkUpdate(
  userId: string,
  { hostIds, updates, addTags }: BulkUpdate,
  requestMeta: ReturnType<typeof getRequestMeta>,
): Promise<{ updated: number; failed: number; errors: string[] } | null> {
  const repository = createCurrentHostRepository();
  const owned = await repository.listBulkUpdateState(userId, hostIds);
  const ids = owned.map((host) => host.id);
  const keys = Object.keys(updates);
  // Pins stay the user's own on a managed host.
  if (keys.some((key) => key !== "pin")) assertHostsUnlocked(ids);
  if (ids.length === 0) return null;

  const errors: string[] = [];
  const failed = hostIds.length - ids.length;
  if (failed > 0) errors.push(`${failed} host(s) not found or not owned`);

  const { pin, statusCheckEnabled, color } = updates;
  const place = await placement(userId, ids, updates);
  const columns: Record<string, unknown> = {
    ...(typeof pin === "boolean" ? { pin } : {}),
    ...(typeof statusCheckEnabled === "boolean" ? { statusCheckEnabled } : {}),
    ...normalizeHostLookFields({ color }),
    ...place,
  };
  if (Object.keys(columns).length > 0) {
    await repository.updateManyForUser(userId, ids, columns);
  }
  if (addTags) await tagHosts(userId, owned, addTags);
  if (typeof statusCheckEnabled === "boolean") {
    await changeHostOverrides(ids, { own: [["core", "statusCheckEnabled"]] });
  }
  if (place.folder) {
    for (const { id, folder: from } of owned) {
      await followHostWrite(userId, id, place.folder, { from });
    }
  }
  if ("parentHostId" in place) {
    void recompute({ userIds: [userId] }).catch(() => {});
  }
  errors.push(...(await switchPlugins(userId, ids, updates.pluginEnable)));
  const reset = readDefaultsReset(updates.resetDefaults);
  if (reset) await changeHostOverrides(ids, reset);

  if (keys.some((key) => !LOOKS.has(key))) {
    for (const id of ids) {
      notifyStatsHostUpdated(id, userId, "host_bulk_update");
    }
  }
  await logAudit({
    userId,
    username: await getAuditUsername(userId),
    action: "update_host",
    resourceType: "host",
    resourceName: ids.length === 1 ? undefined : `${ids.length} hosts`,
    resourceId: ids.length === 1 ? String(ids[0]) : undefined,
    details: JSON.stringify({ changed: keys, hostIds: ids }),
    ...requestMeta,
    success: true,
  });
  return { updated: ids.length, failed, errors };
}
