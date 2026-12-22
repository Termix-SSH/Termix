import { registerSourceType } from "../../hosts/sources/registry.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import { adoptAccounts } from "./adopt.js";
import { PROVIDERS } from "./providers/index.js";
import { cloudSource } from "./source.js";

export async function start(feature: FeatureContext): Promise<void> {
  const ctx = pluginContextFor(feature);
  for (const provider of PROVIDERS) {
    ctx.disposables.add(registerSourceType(cloudSource(ctx, provider)));
  }
  await adoptAccounts(ctx).catch((error: unknown) =>
    ctx.log.warn(
      `Could not move cloud accounts to host sources: ${getErrorMessage(error)}`,
    ),
  );
}
