import type { Router } from "express";
import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import type { SnippetRepository } from "./repository.js";
import type { SecretStore } from "./secrets.js";
import { registerFoldersRoutes } from "./folders-routes.js";
import { registerExecuteRoutes } from "./execute-routes.js";
import { registerEntriesRoutes } from "./entries-routes.js";
import { registerSharingRoutes } from "./sharing-routes.js";
export { stringValues } from "./route-helpers.js";
export function registerSnippetRoutes(
  router: Router,
  repo: SnippetRepository,
  ctx: PluginContext,
  secrets?: SecretStore,
): void {
  registerFoldersRoutes(router, repo, ctx);
  registerExecuteRoutes(router, repo, ctx, secrets);
  registerEntriesRoutes(router, repo, ctx);
  registerSharingRoutes(router, repo, ctx);
}
