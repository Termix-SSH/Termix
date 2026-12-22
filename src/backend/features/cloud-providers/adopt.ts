/**
 * The accounts of 26.12 become host sources, with their keys and the hosts
 * they made. An account's own rows go once its source is there, so no second
 * copy of its keys stays behind and every account moves only once.
 */

import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type {
  PluginContext,
  PluginHostRecord,
} from "../../plugins/sdk/backend.js";
import { createCurrentHostSourceRepository } from "../../database/repositories/factory.js";
import type { HostSourceRepository } from "../../database/repositories/host-source-repository.js";
import type { Written } from "../../hosts/sources/reconcile.js";
import { sourceConfig } from "../../hosts/sources/run.js";
import {
  MAX_INTERVAL_MINUTES,
  MIN_INTERVAL_MINUTES,
} from "../../hosts/sources/schedule.js";
import { findUsableCredential } from "../../hosts/usable-credential.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { PROVIDERS } from "./providers/index.js";
import type { Provider } from "./providers/types.js";
import { GONE_TAG, machineId } from "./source.js";
import { accounts, instances } from "./tables.js";

export interface AccountRow {
  id: number;
  ownerId: string;
  provider: string;
  name: string;
  credentials: string;
  folder: string | null;
  defaultUser: string | null;
  defaultCredentialId: number | null;
  addressPreference: string;
  syncMode: string;
  intervalMinutes: number;
  onRemoved: string;
  status: string;
  lastSyncAt: string | null;
}

export interface InstanceRow {
  id: number;
  accountId: number;
  instanceId: string;
  hostId: number;
  signature: string | null;
  state: string | null;
}

const ON_GONE = { keep: "keep", mark: "tag", delete: "delete" } as const;

/** The account's keys, split the way the new form keeps them. */
export function splitKeys(
  provider: Provider,
  keys: Record<string, unknown>,
): { config: Record<string, string>; secrets: Record<string, string> } {
  const config: Record<string, string> = {};
  const secrets: Record<string, string> = {};
  for (const { key, kind } of provider.fields) {
    const value = typeof keys[key] === "string" ? keys[key].trim() : "";
    if (kind !== "secret") config[key] = value;
    else if (value) secrets[key] = value;
  }
  return { config, secrets };
}

const cloudTags = (host: PluginHostRecord) =>
  (host.tags ?? "")
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag.startsWith("cloud:"));

/**
 * What the plugin last wrote on a host. It only kept a hash, so a host that
 * still matches it follows the cloud in everything, and one changed by hand
 * keeps its name and folder.
 */
export function writtenOn(
  host: PluginHostRecord,
  row: Pick<InstanceRow, "signature">,
  folder: string,
): Written {
  const all = cloudTags(host);
  const goneTagged = all.includes(GONE_TAG);
  const tags = all.filter((tag) => tag !== GONE_TAG);
  const signature = createHash("sha256")
    .update(JSON.stringify([host.name, host.ip, tags]))
    .digest("hex")
    .slice(0, 40);
  const written: Written = { tags, ip: host.ip };
  if (goneTagged) written.goneTagged = true;
  if (signature === row.signature) {
    written.name = host.name ?? "";
    if (!host.parentHostId && (host.folder ?? "") === folder) {
      written.place = `folder:${folder}`;
    }
  }
  return written;
}

export function sourceFromAccount(row: AccountRow) {
  return {
    type: row.provider,
    name: row.name,
    username: row.defaultUser?.trim() || null,
    folder: row.folder?.trim() || null,
    placement: "folder" as const,
    keepInSync: row.syncMode === "auto",
    intervalMinutes: Math.min(
      MAX_INTERVAL_MINUTES,
      Math.max(MIN_INTERVAL_MINUTES, Math.round(row.intervalMinutes) || 60),
    ),
    onGone: ON_GONE[row.onRemoved as keyof typeof ON_GONE] ?? "keep",
    lastSyncAt: row.lastSyncAt,
    lastStatus: row.status === "ok" ? ("ok" as const) : null,
  };
}

type Store = Pick<
  HostSourceRepository,
  "create" | "listByUser" | "saveLink" | "delete"
>;

/** Runs on every start. There is nothing to do once every account moved. */
export async function adoptAccounts(
  ctx: PluginContext,
  store: Store = createCurrentHostSourceRepository(),
  usable = findUsableCredential,
): Promise<void> {
  const { isLinkedDesktop } = await import("../../plugins/manage.js");
  // Its server has the sources.
  if (await isLinkedDesktop()) return;
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const accountTable: any = await ctx.db.define(accounts);
  const instanceTable: any = await ctx.db.define(instances);
  const db = await ctx.db.client<any>();
  /* eslint-enable @typescript-eslint/no-explicit-any */
  const rows: AccountRow[] = await db.select().from(accountTable);

  const move = async (row: AccountRow) => {
    const provider = PROVIDERS.find(({ id }) => id === row.provider);
    if (!provider) throw new Error("Unknown provider");
    const keys = await ctx.secrets.unseal(row.credentials);
    if (!keys) throw new Error("The saved keys can't be read");
    const { config, secrets } = splitKeys(provider, JSON.parse(keys));
    const values = sourceFromAccount(row);
    const credentialId =
      row.defaultCredentialId &&
      (await usable(row.defaultCredentialId, row.ownerId))
        ? row.defaultCredentialId
        : null;

    // One left from a start that stopped halfway is made again.
    for (const old of await store.listByUser(row.ownerId)) {
      if (
        old.type === values.type &&
        sourceConfig(old).fromAccount === row.id
      ) {
        await store.delete(row.ownerId, old.id);
      }
    }
    const source = await store.create({
      ...values,
      userId: row.ownerId,
      config: JSON.stringify({
        ...config,
        address: row.addressPreference,
        fromAccount: row.id,
      }),
      secrets: JSON.stringify(secrets),
      authType: credentialId ? "credential" : "none",
      credentialId,
      scope: null,
    });

    const links: InstanceRow[] = await db
      .select()
      .from(instanceTable)
      .where(eq(instanceTable.accountId, row.id));
    const hosts = new Map(
      (await ctx.hosts.listOwned()).map((host) => [host.id, host]),
    );
    const folder = values.folder ?? values.name;
    for (const link of links) {
      const host = hosts.get(link.hostId);
      if (!host) continue;
      await store.saveLink(source.id, machineId(link.instanceId), {
        hostId: host.id,
        waiting: false,
        written: JSON.stringify(writtenOn(host, link, folder)),
        goneAt:
          link.state === "gone"
            ? (row.lastSyncAt ?? new Date().toISOString())
            : null,
      });
    }

    await db.delete(instanceTable).where(eq(instanceTable.accountId, row.id));
    await db.delete(accountTable).where(eq(accountTable.id, row.id));
    await ctx.db.persist();
  };

  let moved = 0;
  for (const row of rows) {
    try {
      await ctx.asUser(row.ownerId, () => move(row));
      moved++;
    } catch (error) {
      ctx.log.warn(
        `Could not move cloud account ${row.id} to host sources: ${getErrorMessage(error)}`,
      );
    }
  }
  if (moved > 0)
    ctx.log.info(`Moved ${moved} cloud account(s) to host sources`);
}
