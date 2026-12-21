import type { Router } from "express";
import type { PluginContext } from "../../plugins/sdk/backend.js";
import { sources } from "./tables.js";
import { createSecretSourceRepository } from "./repository.js";
import { createTokenStore } from "./token-store.js";
import { registerSecretSourceRoutes } from "./routes.js";
import { registerSecretResolvers } from "./resolver.js";
import { createVaultSessions } from "./bitwarden/vault-sessions.js";

export async function activate(ctx: PluginContext): Promise<void> {
  const table = await ctx.db.define(sources);
  const repository = createSecretSourceRepository(ctx.db, table);
  const deps = {
    ctx,
    tokenStore: createTokenStore(ctx),
    sessions: createVaultSessions(ctx),
  };

  registerSecretSourceRoutes(ctx.http.router<Router>(), deps, repository);
  registerSecretResolvers(deps, repository);
}
