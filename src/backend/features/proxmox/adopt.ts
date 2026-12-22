/**
 * Hosts 26.12 imported and kept in sync by a node's own settings become a
 * host source once. The guests are linked to it right away, and the next
 * sync finds them by those links, so nothing is imported twice.
 */

import type { PluginContext } from "../../plugins/sdk/backend.js";
import { createCurrentHostSourceRepository } from "../../database/repositories/factory.js";
import type {
  HostSourceRecord,
  HostSourceRepository,
} from "../../database/repositories/host-source-repository.js";
import {
  MAX_INTERVAL_MINUTES,
  MIN_INTERVAL_MINUTES,
} from "../../hosts/sources/schedule.js";
import { findUsableCredential } from "../../hosts/usable-credential.js";
import { scopeOf } from "./source.js";
import { asObject, claimOf, guestLinkOf } from "./guest-link.js";

const DONE_KEY = "sources-adopted";
const OLD_INTERVAL_MINUTES = 15;

const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

/**
 * The login the plugin gave new guests: a login type that needs no secret,
 * else the chosen credential or the node's own, else asking for it.
 */
export function guestLogin(
  config: Record<string, unknown>,
  nodeCredentialId: number | null,
): Pick<HostSourceRecord, "authType" | "credentialId"> {
  const authType = text(config.defaultAuthType);
  if (authType && !["credential", "password", "key"].includes(authType)) {
    return { authType, credentialId: null };
  }
  const credentialId =
    typeof config.defaultCredentialId === "number"
      ? config.defaultCredentialId
      : nodeCredentialId;
  return credentialId
    ? { authType: "credential", credentialId }
    : { authType: "none", credentialId: null };
}

export function sourceFromNode(
  node: {
    id: number;
    name: string | null;
    ip: string;
    credentialId: number | null;
  },
  config: Record<string, unknown>,
) {
  const minutes = Number(config.syncIntervalMinutes) || OLD_INTERVAL_MINUTES;
  return {
    type: "proxmox",
    name: node.name || node.ip,
    config: JSON.stringify({
      hostId: node.id,
      preferredPrefixes: text(config.preferredPrefixes),
    }),
    secrets: null,
    ...guestLogin(config, node.credentialId),
    username: null,
    folder: text(config.folderName) || null,
    placement: (config.nestUnderNode === true
      ? "parent"
      : config.groupByNode === true
        ? "group"
        : "folder") as HostSourceRecord["placement"],
    keepInSync: config.autoSyncEnabled === true,
    intervalMinutes: Math.min(
      MAX_INTERVAL_MINUTES,
      Math.max(MIN_INTERVAL_MINUTES, Math.round(minutes)),
    ),
    onGone: (config.markMissingGuests === false
      ? "keep"
      : "tag") as HostSourceRecord["onGone"],
    lastSyncAt: text(config.lastSyncAt) || null,
  };
}

type Store = Pick<HostSourceRepository, "create" | "listByUser" | "saveLink">;

async function adoptForUser(
  ctx: PluginContext,
  store: Store,
  userId: string,
  usable: typeof findUsableCredential,
): Promise<number> {
  const hosts = await ctx.hosts.listOwned();
  const existing = await store.listByUser(userId);
  const taken = new Set<number>();
  let made = 0;
  for (const node of hosts) {
    if (node.pluginSettings.enableProxmox !== true) continue;
    const config = asObject(node.pluginSettings.proxmoxConfig);
    // A guest is never a node, even when it was switched on by hand.
    if (guestLinkOf(config)) continue;
    if (
      existing.some(
        (source) =>
          source.type === "proxmox" &&
          asObject(source.config).hostId === node.id,
      )
    ) {
      continue;
    }
    const guests = hosts.flatMap((host) => {
      const claim = claimOf(host, {
        hostId: node.id,
        syncId: node.syncId,
        clusterName: null,
      });
      return claim && !taken.has(host.id) ? [{ host, claim }] : [];
    });
    // Turned on for something else than importing.
    if (guests.length === 0 && config.autoSyncEnabled !== true) continue;

    const values = sourceFromNode(node, config);
    // Two nodes of one cluster know each other's guests by the scope.
    const cluster = guests
      .map(({ host }) => guestLinkOf(host.pluginSettings.proxmoxConfig))
      .find((link) => link?.clusterName)?.clusterName;
    if (values.credentialId && !(await usable(values.credentialId, userId))) {
      Object.assign(values, { authType: "none", credentialId: null });
    }
    const source = await store.create({
      ...values,
      scope: cluster ? scopeOf(cluster, node) : null,
      userId,
    });
    made++;
    const machines = new Set<string>();
    for (const { host, claim } of guests) {
      if (machines.has(claim.machineId)) continue;
      machines.add(claim.machineId);
      taken.add(host.id);
      await store.saveLink(source.id, claim.machineId, { hostId: host.id });
    }
  }
  return made;
}

/** Runs on every start until it got through once. */
export async function adoptOldSources(
  ctx: PluginContext,
  store: Store = createCurrentHostSourceRepository(),
  usable = findUsableCredential,
): Promise<void> {
  if (await ctx.kv.get(DONE_KEY)) return;
  const { isLinkedDesktop } = await import("../../plugins/manage.js");
  // Its server has the sources.
  if (await isLinkedDesktop()) return;
  const nodes = await ctx.settings.listHostValues<unknown>("enableProxmox");
  const owners = new Set(
    nodes.flatMap((node) => (node.value === true ? [node.userId] : [])),
  );
  let made = 0;
  for (const userId of owners) {
    made += await ctx.asUser(userId, () =>
      adoptForUser(ctx, store, userId, usable),
    );
  }
  await ctx.kv.set(DONE_KEY, true);
  if (made > 0) ctx.log.info(`Moved ${made} Proxmox node(s) to host sources`);
}
