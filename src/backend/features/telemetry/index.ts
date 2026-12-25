import { getPluginRuntime } from "../../plugins/index.js";
import type { FeatureContext } from "../types.js";
import { activate } from "./activate.js";

export async function start(ctx: FeatureContext): Promise<void> {
  const pluginWasOff = await ctx.pluginWasOff.get();
  await activate(ctx, {
    pluginWasOff,
    pluginTabs: () =>
      getPluginRuntime()
        .loader.list()
        .flatMap(({ manifest }) =>
          (manifest.contributes?.tabs ?? []).map(({ id }) => id),
        ),
  });
  if (pluginWasOff) await ctx.pluginWasOff.clear();
}
