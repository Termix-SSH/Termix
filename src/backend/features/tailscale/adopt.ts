/**
 * The API key of the 26.12 device list becomes a host source of an admin.
 * It is not kept in sync, since the old list never added a host by itself.
 * The old rows go once the source is there, so only one copy of the key
 * stays.
 */

import type { PluginContext } from "../../plugins/sdk/backend.js";
import {
  createCurrentHostSourceRepository,
  createCurrentPluginSettingsRepository,
  createCurrentUserRepository,
} from "../../database/repositories/factory.js";
import type { HostSourceRepository } from "../../database/repositories/host-source-repository.js";
import { sourceConfig } from "../../hosts/sources/run.js";
import { DEFAULT_INTERVAL_MINUTES } from "../../hosts/sources/schedule.js";
import { decryptSystemSecret } from "../../utils/system-secret-crypto.js";
import { AUTH_TYPE } from "./provider.js";

const OLD_KEYS = ["provider", "apiBaseUrl", "alertOffline", "apiKey"];
const TAILSCALE_API = "https://api.tailscale.com/api/v2";

interface OldSettings {
  get(key: string): Promise<string>;
  clear(): Promise<void>;
}

export function oldSettings(): OldSettings {
  const rows = createCurrentPluginSettingsRepository();
  return {
    async get(key) {
      const row = await rows.get("tailscale", "admin", null, key);
      if (!row?.value) return "";
      const value: unknown = JSON.parse(row.value);
      if (typeof value !== "string" || !value) return "";
      return (row.encrypted ? await decryptSystemSecret(value) : value).trim();
    },
    async clear() {
      // The key last: while it is there the next start does this again.
      for (const key of OLD_KEYS) {
        await rows.delete("tailscale", "admin", null, key);
      }
    },
  };
}

/** The admin whose hosts came from the list, else the first one. */
async function ownerOf(ctx: PluginContext): Promise<string | null> {
  const admins = (await createCurrentUserRepository().listAll()).filter(
    (user) => user.isAdmin && !user.disabledAt,
  );
  for (const { id } of admins) {
    const hosts = await ctx.asUser(id, () => ctx.hosts.listOwned());
    if (hosts.some((host) => host.authType === AUTH_TYPE)) return id;
  }
  return admins[0]?.id ?? null;
}

export async function adoptDeviceList(
  ctx: PluginContext,
  old: OldSettings = oldSettings(),
  store: Pick<
    HostSourceRepository,
    "create" | "listByUser" | "delete"
  > = createCurrentHostSourceRepository(),
  owner: (ctx: PluginContext) => Promise<string | null> = ownerOf,
): Promise<void> {
  const { isLinkedDesktop } = await import("../../plugins/manage.js");
  // Its server has the sources.
  if (await isLinkedDesktop()) return;
  const apiKey = await old.get("apiKey");
  if (!apiKey) return;
  const type =
    (await old.get("provider")) === "headscale" ? "headscale" : "tailscale";
  const url = (await old.get("apiBaseUrl")).replace(/\/+$/, "");
  if (type === "headscale" ? !url : url && url !== TAILSCALE_API) {
    ctx.log.warn(
      "The saved Tailscale API key was left alone: its server address is missing or not Tailscale's. Add the devices as a host source instead.",
    );
    return;
  }
  const userId = await owner(ctx);
  if (!userId) return;

  // One left from a start that stopped halfway is made again.
  for (const source of await store.listByUser(userId)) {
    if (sourceConfig(source).fromDeviceList) {
      await store.delete(userId, source.id);
    }
  }
  await store.create({
    userId,
    type,
    name: type === "headscale" ? "Headscale" : "Tailscale",
    config: JSON.stringify({
      ...(type === "headscale" ? { url } : {}),
      fromDeviceList: true,
    }),
    secrets: JSON.stringify({ apiKey }),
    // Headscale does not say which nodes have Tailscale SSH on.
    authType: type === "headscale" ? AUTH_TYPE : "none",
    placement: "folder",
    keepInSync: false,
    intervalMinutes: DEFAULT_INTERVAL_MINUTES,
    onGone: "keep",
  });
  await old.clear();
  ctx.log.info("Moved the Tailscale device list to a host source");
}
