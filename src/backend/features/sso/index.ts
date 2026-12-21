import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import { activate } from "./activate.js";

/**
 * SSO keeps the plugin ctx it had in
 * the sandbox, built here in the main process, with routes, sockets,
 * services and logs going through the built-in feature context.
 */
export async function start(ctx: FeatureContext): Promise<void> {
  const featureCtx = pluginContextFor(ctx);
  const pluginWasOff = await ctx.pluginWasOff.get();
  await activate(featureCtx, { pluginWasOff });
  if (pluginWasOff) await ctx.pluginWasOff.clear();
}
