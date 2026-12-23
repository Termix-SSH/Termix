import type { Router } from "express";
import {
  isIpv4,
  normalizeMac,
} from "../../../types/wake-on-lan/host-settings.js";
import type { ExecClient } from "../../hosts/connect/run-exec.js";
import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import { hostImportNormalizer, mergeOldSettings } from "./adopt.js";
import { createMacLearner, type LearnMac } from "./learn-mac.js";
import { createWakeJobs, registerRoutes } from "./routes.js";
import { createWaker, setWakeOnLan } from "./waker.js";

let learn: LearnMac | null = null;

/** Called with an open terminal's connection. Never throws. */
export async function learnMacAddress(
  hostId: number,
  client: ExecClient,
): Promise<void> {
  await learn?.(hostId, client).catch(() => {});
}

export async function start(feature: FeatureContext): Promise<void> {
  const ctx = pluginContextFor(feature);
  const waker = createWaker(ctx);

  ctx.settings.onValidate("host", (values) => {
    const errors: Record<string, string> = {};
    const mac = values.macAddress;
    if (typeof mac === "string" && mac.trim() && !normalizeMac(mac)) {
      errors.macAddress = "Not a MAC address";
    }
    const broadcast = values.broadcastAddress;
    if (
      typeof broadcast === "string" &&
      broadcast.trim() &&
      !isIpv4(broadcast.trim())
    ) {
      errors.broadcastAddress = "Not an IPv4 address";
    }
    return errors;
  });
  ctx.registry.provide(
    "wake-on-lan.hostImportNormalizer",
    hostImportNormalizer,
  );
  await mergeOldSettings(ctx).catch((error: unknown) =>
    ctx.log.warn(
      `Could not merge the old wake settings: ${error instanceof Error ? error.message : String(error)}`,
    ),
  );

  setWakeOnLan(waker);
  learn = createMacLearner(ctx, waker);
  ctx.disposables.add(() => {
    setWakeOnLan(null);
    learn = null;
  });
  // Plugins may use this service. Turning hosts off went with the plugin.
  ctx.services.provide("wake-on-lan.send", {
    wake: (hostId: number) => waker.send(hostId),
    shutdown: () =>
      Promise.reject(new Error("Termix can't shut hosts down anymore")),
  });
  registerRoutes(ctx.http.router<Router>(), ctx, createWakeJobs(ctx, waker));
}
