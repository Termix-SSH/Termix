import { createFeatureAuth } from "../auth.js";
import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import { activate } from "./activate.js";

/**
 * Runs with the plugin ctx it had in the sandbox, built in the main process.
 * Its auth types go through the built-in feature auth, like OPKSSH.
 */
export async function start(ctx: FeatureContext): Promise<void> {
  const auth = createFeatureAuth(ctx);
  await activate(pluginContextFor(ctx), {
    registerProvider: (provider) => auth.registerSshAuthProvider(provider),
  });
}
