import type { Router } from "express";
import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import { providers } from "./tables.js";
import {
  createProviderStore,
  getOidcConfigFromEnv,
  type ProviderStore,
} from "./providers.js";
import { createSsoLogin, METHOD_ID } from "./login.js";
import { PUBLIC_PATHS, registerSsoRoutes } from "./routes.js";
import { setOidcFetch } from "./oidc-protocol.js";
import { createLogout } from "./logout.js";

/**
 * Whether the login page starts the first provider without a click. The
 * OIDC_SILENT_LOGIN_DEFAULT environment variable pins it either way.
 */
export async function silentLoginDefault(ctx: PluginContext): Promise<boolean> {
  const pinned = process.env.OIDC_SILENT_LOGIN_DEFAULT;
  if (pinned !== undefined) return pinned.trim().toLowerCase() === "true";
  return (await ctx.settings.get("silentLoginDefault")) === true;
}

/**
 * SSO that was off before it became built in stays off, but only when there
 * is a provider it would turn back on.
 */
async function keepOff(ctx: PluginContext, store: ProviderStore) {
  const rows = await store.listRows();
  if (getOidcConfigFromEnv() || rows.some((row) => row.enabled)) {
    await ctx.settings.set("enabled", false);
  }
}

export async function activate(
  ctx: PluginContext,
  options: { pluginWasOff?: boolean } = {},
) {
  setOidcFetch(ctx.fetch);
  const table = await ctx.db.define(providers);
  const store = createProviderStore(ctx, table);
  if (options.pluginWasOff) await keepOff(ctx, store);
  const login = createSsoLogin(ctx, store);

  // One button per enabled provider.
  ctx.auth.registerLoginMethod({
    id: METHOD_ID,
    labelKey: "loginWithSso",
    icon: "key-round",
    kind: "redirect",
    external: true,
    describe: async () => {
      const autoStart = await silentLoginDefault(ctx);
      return (await store.listInstances()).map((instance, index) => ({
        ...instance,
        enabled: true,
        ...(autoStart && index === 0 ? { autoStart: true } : {}),
      }));
    },
    start: login.start,
    callback: login.callback,
    // Termix 26.11.3 and later ask for it on sign out; older ones skip it.
    ...({ logoutRedirect: createLogout(ctx, store) } as object),
  });

  registerSsoRoutes(
    ctx.http.router<Router>({ public: PUBLIC_PATHS }),
    ctx,
    store,
    login,
  );
}

export async function deactivate() {
  // Everything else was registered through ctx and is disposed by core.
  setOidcFetch(null);
}
