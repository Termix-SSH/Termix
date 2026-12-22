import { registerSourceType } from "../../hosts/sources/registry.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { createFeatureAuth } from "../auth.js";
import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import { adoptDeviceList } from "./adopt.js";
import { tailscaleSshAuthProvider } from "./provider.js";
import { headscaleSource, tailscaleSource } from "./source.js";

export async function start(feature: FeatureContext): Promise<void> {
  createFeatureAuth(feature).registerSshAuthProvider(tailscaleSshAuthProvider);
  const ctx = pluginContextFor(feature);
  ctx.disposables.add(registerSourceType(tailscaleSource(ctx)));
  ctx.disposables.add(registerSourceType(headscaleSource(ctx)));
  await adoptDeviceList(ctx).catch((error: unknown) =>
    ctx.log.warn(
      `Could not move the Tailscale device list to a host source: ${getErrorMessage(error)}`,
    ),
  );
}
