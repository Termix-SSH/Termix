import { createFeatureAuth } from "../auth.js";
import type { FeatureContext } from "../types.js";
import { tailscaleSshAuthProvider } from "./provider.js";

export function start(ctx: FeatureContext): void {
  createFeatureAuth(ctx).registerSshAuthProvider(tailscaleSshAuthProvider);
}
