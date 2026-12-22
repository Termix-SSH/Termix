import type { Router } from "express";
import { registerSourceType } from "../../hosts/sources/registry.js";
import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import { adoptOldSources } from "./adopt.js";
import { registerConsole } from "./console.js";
import { registerRoutes } from "./routes.js";
import { proxmoxSource } from "./source.js";

export async function start(feature: FeatureContext): Promise<void> {
  const ctx = pluginContextFor(feature);
  registerRoutes(ctx.http.router<Router>(), ctx);
  registerConsole(ctx);
  ctx.disposables.add(registerSourceType(proxmoxSource(ctx)));
  await adoptOldSources(ctx).catch((error: unknown) =>
    ctx.log.warn(
      `Could not move Proxmox nodes to host sources: ${error instanceof Error ? error.message : String(error)}`,
    ),
  );
}
