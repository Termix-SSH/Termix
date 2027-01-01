import { registerSourceType } from "../../hosts/sources/registry.js";
import { getErrorMessage } from "../../utils/error-message.js";
import type { FeatureContext } from "../types.js";
import { adoptDeviceList } from "./adopt.js";
import { tailscaleSshAuthProvider } from "./provider.js";
import { registerDeviceRoutes } from "./routes.js";
import { headscaleSource, tailscaleSource } from "./source.js";

export async function start(ctx: FeatureContext): Promise<void> {
  registerDeviceRoutes(ctx.http.router(), ctx);
  ctx.auth.registerSshAuthProvider(tailscaleSshAuthProvider);
  ctx.disposables.add(registerSourceType(tailscaleSource(ctx)));
  ctx.disposables.add(registerSourceType(headscaleSource(ctx)));
  await adoptDeviceList(ctx).catch((error: unknown) =>
    ctx.log.warn(
      `Could not move the Tailscale device list to a host source: ${getErrorMessage(error)}`,
    ),
  );
}
