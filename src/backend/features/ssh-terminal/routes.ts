import express, { type Router } from "express";
import { type FeatureLogger } from "../shared/logger.js";
import type { HistoryRepository } from "./history-repository.js";
import { registerHistoryRoutes } from "./routes-history.js";
import { registerHistorySearchRoutes } from "./routes-history-search.js";
import { registerSettingsRoutes } from "./routes-settings.js";
import { registerUploadRoutes } from "./routes-uploads.js";
import type { TerminalSessionManager } from "./session-manager.js";
import type { FeatureContext } from "../types.js";

export interface TerminalRouteDeps {
  ctx: FeatureContext;
  log: FeatureLogger;
  sessionManager: TerminalSessionManager;
  history: HistoryRepository;
}

/**
 * The terminal's HTTP routes, on a router core mounts at
 * /plugin-api/ssh-terminal/. It is created with rawBody so multer can read
 * the upload stream; JSON routes parse their own body.
 */
export function registerTerminalRoutes(
  router: Router,
  deps: TerminalRouteDeps,
): void {
  const json = express.json({ limit: "2mb" });

  registerUploadRoutes(router, deps, json);
  registerSettingsRoutes(router, deps, json);
  // Before the routes that take a host id in the same place.
  registerHistorySearchRoutes(router, deps, json);
  registerHistoryRoutes(router, deps, json);
}
