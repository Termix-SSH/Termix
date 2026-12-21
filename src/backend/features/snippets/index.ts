import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import { activate } from "./activate.js";

/**
 * Same shape as the terminal: Snippets keeps the plugin ctx it had in
 * the sandbox, built here in the main process, with routes, sockets,
 * services and logs going through the built-in feature context.
 */
export async function start(ctx: FeatureContext): Promise<void> {
  const snippetsCtx = pluginContextFor(ctx);
  await activate(snippetsCtx);
}
