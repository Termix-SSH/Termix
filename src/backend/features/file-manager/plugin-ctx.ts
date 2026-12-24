import type { FeatureContext } from "../types.js";

let current: FeatureContext | null = null;

/** Set in activate, cleared on deactivate. */
export function setPluginCtx(ctx: FeatureContext | null): void {
  current = ctx;
}

export function pluginCtx(): FeatureContext {
  if (!current) throw new Error("The plugin is not active");
  return current;
}
