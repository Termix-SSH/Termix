import { onSettingsValidate } from "../../plugins/settings.js";
import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import { issueCertificate } from "./issue.js";
import { registerRoutes } from "./routes.js";
import { createAcmeRunner, type AcmeRunner, type IssueFn } from "./runner.js";
import { checkSettings, readSettings, SETTING_KEYS } from "./settings.js";

const CHECK_EVERY_MS = 60 * 60 * 1000;

export async function start(ctx: FeatureContext): Promise<void> {
  await startWith(ctx);
}

/** `issue` is swapped by tests. */
export async function startWith(
  ctx: FeatureContext,
  issue?: IssueFn,
): Promise<AcmeRunner> {
  if (await ctx.pluginWasOff.get()) {
    await ctx.settings.set("autoRenew", false);
    await ctx.pluginWasOff.clear();
  }

  // Storage and timers as the plugin had them, so its state and its sealed
  // account key carry on.
  const { kv, schedule, rbac } = pluginContextFor(ctx);
  const runner = createAcmeRunner(
    ctx,
    kv,
    issue ??
      ((settings) => issueCertificate(settings, { kv, warn: ctx.log.warn })),
  );
  ctx.disposables.add(runner.dispose, "certificate renewal");

  await runner.syncRenewer();
  for (const key of SETTING_KEYS) {
    ctx.settings.onChange(key, () => {
      runner
        .syncRenewer()
        .catch((error) =>
          ctx.log.warn(`Could not read the renewal settings: ${String(error)}`),
        );
    });
  }
  ctx.disposables.add(
    onSettingsValidate(ctx.id, "admin", async (values) =>
      checkSettings(values, await readSettings(ctx)),
    ),
    "settings check",
  );

  // The first check comes within a minute of the start.
  schedule.every(CHECK_EVERY_MS, () => runner.check().then(() => undefined), {
    id: "check",
    jitterMs: 60_000,
  });

  registerRoutes(ctx.http.router(), ctx, rbac, runner);
  return runner;
}
