import { registerSourceType } from "../../hosts/sources/registry.js";
import { getErrorMessage } from "../../utils/error-message.js";
import type { FeatureContext } from "../types.js";
import { adoptAccounts } from "./adopt.js";
import { PROVIDERS } from "./providers/index.js";
import { cloudSource } from "./source.js";

export async function start(ctx: FeatureContext): Promise<void> {
  for (const provider of PROVIDERS) {
    ctx.disposables.add(registerSourceType(cloudSource(ctx, provider)));
  }
  await adoptAccounts(ctx).catch((error: unknown) =>
    ctx.log.warn(
      `Could not move cloud accounts to host sources: ${getErrorMessage(error)}`,
    ),
  );
}
