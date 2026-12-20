import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import { activate } from "./activate.js";

/**
 * Same shape as the terminal: remote desktop keeps the plugin ctx it had in
 * the sandbox, built here in the main process, with routes, sockets,
 * services and logs going through the built-in feature context.
 */
export async function start(ctx: FeatureContext): Promise<void> {
  const desktopCtx = pluginContextFor(ctx);
  await activate(desktopCtx);
}
