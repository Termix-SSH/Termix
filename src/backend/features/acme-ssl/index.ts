import { onSettingsValidate } from "../../plugins/settings.js";
import type { FeatureContext } from "../types.js";
import { askRenewalTime } from "./ari.js";
import { issueCertificate } from "./issue.js";
import { registerRoutes } from "./routes.js";
import { createAcmeRunner, type AcmeRunner, type Authority } from "./runner.js";
import { checkSettings, readSettings, SETTING_KEYS } from "./settings.js";

const CHECK_EVERY_MS = 60 * 60 * 1000;

export async function start(ctx: FeatureContext): Promise<void> {
  await startWith(ctx);
}

/** `authority` is swapped by tests. */
export async function startWith(
  ctx: FeatureContext,
  authority?: Authority,
): Promise<AcmeRunner> {
  if (await ctx.pluginWasOff.get()) {
    await ctx.settings.set("autoRenew", false);
    await ctx.pluginWasOff.clear();
  }

  const { kv } = ctx;
  const runner = createAcmeRunner(
    ctx,
    kv,
    authority ?? {
      issue: (settings, replaces) =>
        issueCertificate(settings, { kv, warn: ctx.log.warn }, replaces),
      renewalTime: askRenewalTime,
    },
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
  ctx.schedule.every(
    CHECK_EVERY_MS,
    () => runner.check().then(() => undefined),
    {
      id: "check",
      jitterMs: 60_000,
    },
  );

  registerRoutes(ctx.http.router(), ctx, ctx.rbac, runner);
  return runner;
}
