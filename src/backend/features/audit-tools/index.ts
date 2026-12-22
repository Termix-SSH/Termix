import {
  createCurrentLazyPluginStorageRepository,
  createCurrentPluginSettingsRepository,
} from "../../database/repositories/factory.js";
import { onSettingsValidate } from "../../plugins/settings.js";
import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import {
  checkSettings,
  chooseCollector,
  type CollectorSettings,
} from "./collector.js";
import { createForwarder, OLD_POSITION_KEY, STATE_KEY } from "./forwarder.js";
import { registerRoutes } from "./routes.js";

/** Set when the plugin was off, so the deployment variable does not turn it on. */
const ENV_OFF_KEY = "ignoreEnv";

export async function start(ctx: FeatureContext): Promise<void> {
  const storage = createCurrentLazyPluginStorageRepository;

  if (await ctx.pluginWasOff.get()) {
    const settings = createCurrentPluginSettingsRepository();
    for (const key of ["url", "token"]) {
      await settings.delete(ctx.id, "admin", null, key);
    }
    for (const key of [STATE_KEY, OLD_POSITION_KEY]) {
      await storage().delete(ctx.id, key);
    }
    await storage().set(ctx.id, ENV_OFF_KEY, "true");
    await ctx.pluginWasOff.clear();
  }

  const text = async (key: string) =>
    String((await ctx.settings.get<string>(key)) ?? "").trim();

  // Read every time, so a change on another server counts right away.
  const savedSettings = async (): Promise<CollectorSettings> => ({
    url: await text("url"),
    token: await text("token"),
    allowPrivate: (await ctx.settings.get<boolean>("allowPrivate")) === true,
  });

  const readCollector = async () => {
    const saved = await savedSettings();
    const ignoreEnv =
      !saved.url && (await storage().get(ctx.id, ENV_OFF_KEY)) !== null;
    return chooseCollector(saved, ignoreEnv ? {} : process.env);
  };

  const forwarder = createForwarder(ctx, readCollector);
  ctx.disposables.add(() => forwarder.stop(), "audit forwarding");
  ctx.disposables.add(forwarder.listen(), "audit listener");

  for (const key of ["url", "token", "allowPrivate"]) {
    ctx.settings.onChange(key, forwarder.restart);
  }
  ctx.settings.onChange("url", (value) => {
    if (value) {
      void storage()
        .delete(ctx.id, ENV_OFF_KEY)
        .catch(() => {});
    }
  });
  ctx.disposables.add(
    onSettingsValidate(ctx.id, "admin", async (values) =>
      checkSettings(values, await savedSettings()),
    ),
    "settings check",
  );

  registerRoutes(
    ctx.http.router(),
    ctx,
    pluginContextFor(ctx).rbac,
    forwarder,
    savedSettings,
  );
  forwarder.start();
}
