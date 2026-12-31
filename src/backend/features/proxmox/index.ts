import { registerSourceType } from "../../hosts/sources/registry.js";
import type { FeatureContext } from "../types.js";
import { adoptOldSources } from "./adopt.js";
import { registerConsole } from "./console.js";
import { registerRoutes } from "./routes.js";
import { proxmoxSource } from "./source.js";
import { getErrorMessage } from "../../utils/error-message.js";

export async function start(ctx: FeatureContext): Promise<void> {
  registerRoutes(ctx.http.router(), ctx);
  registerConsole(ctx);
  ctx.disposables.add(registerSourceType(proxmoxSource(ctx)));
  await adoptOldSources(ctx).catch((error: unknown) =>
    ctx.log.warn(
      `Could not move Proxmox nodes to host sources: ${getErrorMessage(error)}`,
    ),
  );
}
