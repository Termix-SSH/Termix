import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import { activate } from "./activate.js";

/**
 * Sync keeps the plugin ctx it had in the sandbox, built here in the main
 * process. /sync/v2 and /sync/link still reach it through ctx.sync.provide.
 */
export async function start(ctx: FeatureContext): Promise<void> {
  const pluginWasOff = await ctx.pluginWasOff.get();
  await activate(pluginContextFor(ctx), { pluginWasOff });
  if (pluginWasOff) await ctx.pluginWasOff.clear();
}
