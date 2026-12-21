import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import { activate } from "./activate.js";

export async function start(ctx: FeatureContext): Promise<void> {
  await activate(pluginContextFor(ctx));
}
