import type { Router } from "express";
import type { FeatureContext } from "../types.js";
import type { SnippetRepository } from "./repository.js";
import type { SecretStore } from "./secrets.js";
import { registerFoldersRoutes } from "./folders-routes.js";
import { registerExecuteRoutes } from "./execute-routes.js";
import { registerEntriesRoutes } from "./entries-routes.js";
import { registerSharingRoutes } from "./sharing-routes.js";
import { registerRunsRoutes } from "./runs-routes.js";
import { registerHistoryRoutes } from "./history-routes.js";
import { registerScheduleRoutes } from "./schedules-routes.js";
import type { SnippetHistory } from "./history.js";
import type { SnippetSchedules } from "./schedules.js";
import type { RunStore } from "./runs.js";

export function registerSnippetRoutes(
  router: Router,
  repo: SnippetRepository,
  ctx: FeatureContext,
  secrets?: SecretStore,
  extras: {
    runs?: RunStore;
    history?: SnippetHistory;
    schedules?: SnippetSchedules;
  } = {},
): void {
  const { runs, history, schedules } = extras;
  // Before the /:id routes, which would take "schedules" for an id.
  if (schedules) registerScheduleRoutes(router, repo, schedules, ctx);
  if (history) registerHistoryRoutes(router, repo, history, ctx);
  registerFoldersRoutes(router, repo, ctx);
  registerExecuteRoutes(router, repo, ctx, secrets);
  registerRunsRoutes(router, repo, ctx, secrets, runs);
  registerEntriesRoutes(router, repo, ctx);
  registerSharingRoutes(router, repo, ctx);
}
