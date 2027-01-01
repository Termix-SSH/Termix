/**
 * The tailnet device list phone app 2.x opens from its Hosts page. The devices
 * come from the caller's own Tailscale and Headscale host sources.
 */

import type { Router } from "express";
import { createCurrentHostSourceRepository } from "../../database/repositories/factory.js";
import type { HostSourceRecord } from "../../database/repositories/host-source-repository.js";
import { sourceConfig, usableType } from "../../hosts/sources/run.js";
import { SourceError } from "../../hosts/sources/types.js";
import type { FeatureContext } from "../types.js";
import type { Device } from "./devices.js";
import { tailnetDevices, type TailnetType } from "./source.js";

type TailnetSource = HostSourceRecord & { type: TailnetType };

interface Deps {
  store: () => Pick<
    ReturnType<typeof createCurrentHostSourceRepository>,
    "listByUser" | "openSecrets"
  >;
  usable: (userId: string, type: string) => Promise<unknown>;
}

const isTailnet = (source: HostSourceRecord): source is TailnetSource =>
  source.type === "tailscale" || source.type === "headscale";

/** The shape the app reads. */
const shown = (source: TailnetSource, device: Device) => ({
  id: `${source.id}:${device.id}`,
  name: device.name,
  hostname: device.name,
  addresses: device.addresses,
  os: device.os,
});

export function registerDeviceRoutes(
  router: Router,
  ctx: FeatureContext,
  { store, usable }: Deps = {
    store: createCurrentHostSourceRepository,
    usable: usableType,
  },
): void {
  async function devicesOf(userId: string, source: TailnetSource) {
    await usable(userId, source.type);
    const devices = await tailnetDevices(ctx, source.type, {
      userId,
      config: sourceConfig(source),
      secrets: store().openSecrets(source),
    });
    return devices.map((device) => shown(source, device));
  }

  /**
   * @openapi
   * /plugin-api/tailscale/devices:
   *   get:
   *     summary: Devices in your tailnets
   *     description: Reads the devices of your own Tailscale and Headscale host sources. For the phone app, which adds hosts from this list.
   *     tags:
   *       - Tailscale
   *     responses:
   *       200:
   *         description: "devices and hasApiKey, which is false when you have no such source."
   *       401:
   *         description: Authentication required.
   *       403:
   *         description: You may not add hosts.
   *       502:
   *         description: The tailnet could not be read.
   */
  router.get("/devices", async (_req, res) => {
    const userId = ctx.currentActor()!;
    const sources = (await store().listByUser(userId)).filter(isTailnet);
    const read = await Promise.allSettled(
      sources.map((source) => devicesOf(userId, source)),
    );
    const devices = read.flatMap((one) =>
      one.status === "fulfilled" ? one.value : [],
    );
    const failed = read.find((one) => one.status === "rejected");
    // One broken source does not hide the others.
    if (!failed || devices.length > 0) {
      return void res.json({ devices, hasApiKey: sources.length > 0 });
    }
    const reason: unknown = failed.reason;
    const refused =
      reason instanceof SourceError &&
      reason.key === "hostSources.error.notAllowed";
    if (!refused) ctx.log.warn("Could not read the tailnet device list");
    res.status(refused ? 403 : 502).json({
      devices: [],
      hasApiKey: true,
      error: refused ? "Not allowed" : "Could not read the tailnet",
    });
  });
}
