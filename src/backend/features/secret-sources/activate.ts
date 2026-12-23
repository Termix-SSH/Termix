import type { FeatureContext } from "../types.js";
import { sources } from "./tables.js";
import {
  createSecretSourceRepository,
  type SecretSourceRecord,
} from "./repository.js";
import { createTokenStore } from "./token-store.js";
import { registerSecretSourceRoutes } from "./routes.js";
import { registerSecretResolvers } from "./resolver.js";
import { createVaultSessions } from "./bitwarden/vault-sessions.js";

export async function activate(ctx: FeatureContext): Promise<void> {
  const table = ctx.db.define<SecretSourceRecord>(sources);
  const repository = createSecretSourceRepository(ctx.db, table);
  const deps = {
    ctx,
    tokenStore: createTokenStore(ctx),
    sessions: createVaultSessions(ctx),
  };

  registerSecretSourceRoutes(ctx.http.router(), deps, repository);
  registerSecretResolvers(deps, repository);
}
