import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import { activate } from "./activate.js";

/**
 * The terminal still uses the full plugin ctx it had in the sandbox (ssh,
 * hosts, operations, schedule, ...), built here in the main process. Routes,
 * sockets, services and logs go through the built-in feature context, so
 * they are core routes with no grant or error budget.
 */
export async function start(ctx: FeatureContext): Promise<void> {
  const terminalCtx = pluginContextFor(ctx);
  await activate(terminalCtx);
}
