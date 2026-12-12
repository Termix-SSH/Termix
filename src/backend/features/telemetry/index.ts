import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import { activate } from "./activate.js";

export async function start(ctx: FeatureContext): Promise<void> {
  const pluginWasOff = await ctx.pluginWasOff.get();
  await activate(pluginContextFor(ctx), { pluginWasOff });
  if (pluginWasOff) await ctx.pluginWasOff.clear();
}
