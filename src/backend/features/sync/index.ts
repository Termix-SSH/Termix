import { lastRemotePlugins, mirrorPlugins } from "../../sync/client/plugins.js";
import { setPluginMirror } from "../../sync/host.js";
import type { FeatureContext } from "../types.js";
import { activate } from "./activate.js";

export async function start(ctx: FeatureContext): Promise<void> {
  setPluginMirror({
    mirror: (link) => mirrorPlugins(link as never),
    lastRemote: () => lastRemotePlugins() as never,
  });
  const pluginWasOff = await ctx.pluginWasOff.get();
  await activate(ctx, { pluginWasOff });
  if (pluginWasOff) await ctx.pluginWasOff.clear();
}
