/**
 * 26.12 kept a MAC address twice: in the Wake-on-LAN plugin and in a host's
 * RDP and VNC settings. Both become the one set of host settings, once. What
 * they came from stays where it is.
 */

import {
  isIpv4,
  normalizeMac,
} from "../../../types/wake-on-lan/host-settings.js";
import {
  createCurrentHostResolutionRepository,
  createCurrentPluginSettingsRepository,
} from "../../database/repositories/factory.js";
import type { PluginContext } from "../../plugins/sdk/backend.js";
import { broadcastFor, EVERYONE } from "./magic-packet.js";
import { devices } from "./tables.js";

const DONE_KEY = "wake-settings-merged";

const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";
const isOn = (value: unknown) =>
  value === true || value === 1 || value === "true";

export interface OldDevice {
  hostId: number;
  lanIp: string;
  netmask: string;
  wakeFrom: number | null;
  wakePort: number;
}

/** The wake values of a saved remote desktop config, however it is stored. */
export function desktopConfig(value: unknown): Record<string, unknown> {
  let parsed = value;
  for (let i = 0; i < 2 && typeof parsed === "string"; i++) {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return {};
    }
  }
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
}

/** The settings to write for one host. The plugin's own values win. */
export function mergeOldValues(
  saved: Record<string, unknown>,
  desktop: Record<string, unknown>,
  device: OldDevice | null,
  relaySyncId: string | null,
): Record<string, unknown> {
  const own = normalizeMac(saved.macAddress);
  const mac = own ?? normalizeMac(desktop["wol-mac-addr"]);
  if (!mac) return {};
  const out: Record<string, unknown> = {};
  if (!own) out.macAddress = mac;
  if (!text(saved.broadcastAddress)) {
    const typed = text(desktop["wol-broadcast-addr"]);
    const broadcast =
      isIpv4(typed) && typed !== EVERYONE
        ? typed
        : device && broadcastFor(device.lanIp, device.netmask);
    if (broadcast) out.broadcastAddress = broadcast;
  }
  if (relaySyncId) out.wakeThrough = relaySyncId;
  if (isOn(desktop["wol-send-packet"])) out.wakeOnConnect = true;
  // A saved device has a port even when nobody chose one.
  const port = own && device ? device.wakePort : desktop["wol-udp-port"];
  if (Number(port) !== 9 && Number(port) > 0 && Number(port) <= 65535) {
    out.port = Math.round(Number(port));
  }
  return out;
}

/** Runs on every start until it got through once. */
export async function mergeOldSettings(ctx: PluginContext): Promise<void> {
  if (await ctx.kv.get(DONE_KEY)) return;
  const { isLinkedDesktop } = await import("../../plugins/manage.js");
  // Its server merges them and syncs the result.
  if (await isLinkedDesktop()) return;

  const configs = new Map<number, Record<string, unknown>>();
  for (const row of await createCurrentPluginSettingsRepository().listByKey(
    "remote-desktop",
    "host",
    "guacamoleConfig",
  )) {
    configs.set(Number(row.scopeId), desktopConfig(row.value));
  }
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const db = (await ctx.db.client()) as any;
  const saved: OldDevice[] = await db
    .select()
    .from(await ctx.db.define(devices));
  const byHost = new Map(saved.map((row) => [row.hostId, row]));
  const macs = await ctx.settings.listHostValues<unknown>("macAddress");
  const hosts = createCurrentHostResolutionRepository();

  let merged = 0;
  for (const hostId of new Set([
    ...macs.map((row) => row.hostId),
    ...configs.keys(),
  ])) {
    const device = byHost.get(hostId) ?? null;
    const [relay] = device?.wakeFrom
      ? await hosts.listStatusTargets({ hostIds: [device.wakeFrom] })
      : [];
    const values = mergeOldValues(
      await ctx.settings.getAll("host", hostId),
      configs.get(hostId) ?? {},
      device,
      relay?.syncId ?? null,
    );
    const entries = Object.entries(values);
    if (entries.length === 0) continue;
    // A host deleted since leaves its settings behind.
    if (!(await hosts.findHostOwnerId(hostId))) continue;
    for (const [key, value] of entries) {
      await ctx.settings.setHost(hostId, key, value);
    }
    merged++;
  }
  await ctx.kv.set(DONE_KEY, true);
  if (merged > 0) ctx.log.info(`Merged the wake settings of ${merged} host(s)`);
}

/**
 * Registered as "wake-on-lan.hostImportNormalizer": a 26.12 export may only
 * have the MAC address in its remote desktop settings. Newer exports carry
 * this feature's own settings, which core has written already.
 */
export function hostImportNormalizer(
  raw: Record<string, unknown>,
): Record<string, unknown> | null {
  const plugins = desktopConfig(raw.pluginSettings);
  const own = desktopConfig(plugins["wake-on-lan"]);
  if ("wakeOnConnect" in own) return null;
  const desktop = desktopConfig(
    desktopConfig(plugins["remote-desktop"]).guacamoleConfig ??
      raw.guacamoleConfig,
  );
  // Exports from before the plugin had it as a field of the host.
  const flat = normalizeMac(own.macAddress)
    ? null
    : normalizeMac(raw.macAddress);
  const values = mergeOldValues(
    flat ? { ...own, macAddress: flat } : own,
    desktop,
    null,
    null,
  );
  if (flat) values.macAddress = flat;
  return Object.keys(values).length > 0 ? values : null;
}
