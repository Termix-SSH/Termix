import type { Router } from "express";
import type { PluginContext } from "../../plugins/sdk/backend.js";
import { providers } from "./tables.js";
import { createProviderStore, type ProviderStore } from "./providers.js";
import { createLdapLogin, METHOD_ID } from "./login.js";
import { registerLdapRoutes } from "./routes.js";

/**
 * Directories of a plugin that was off before it became built in stay off
 * until an admin turns each one on.
 */
async function keepOff(store: ProviderStore) {
  for (const row of await store.listRows()) {
    if (row.enabled) await store.update(row.id, { enabled: false });
  }
}

export async function activate(
  ctx: PluginContext,
  options: { pluginWasOff?: boolean } = {},
) {
  const table = await ctx.db.define(providers);
  const store = createProviderStore(ctx, table);
  if (options.pluginWasOff) await keepOff(store);

  // One form per enabled directory, drawn by the sign-in page.
  ctx.auth.registerLoginMethod({
    id: METHOD_ID,
    labelKey: "loginWithLdap",
    icon: "server",
    kind: "form",
    external: true,
    fields: [
      {
        name: "username",
        type: "text",
        labelKey: "username",
        autocomplete: "username",
      },
      {
        name: "password",
        type: "password",
        labelKey: "password",
        autocomplete: "current-password",
      },
    ],
    describe: async () =>
      (await store.listRows()).map((row) => ({
        id: String(row.id),
        label: row.name,
        enabled: !!row.enabled,
        type: "ldap",
      })),
    verify: createLdapLogin(ctx, store),
  });

  registerLdapRoutes(ctx.http.router<Router>(), ctx, store);
}
