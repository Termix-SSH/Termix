import express, { type Router } from "express";
import type { PluginContext } from "../../plugins/sdk/backend.js";
import type { TerminalLogger } from "./helpers.js";
import type { HistoryRepository } from "./history-repository.js";
import { registerHistoryRoutes } from "./routes-history.js";
import { registerSettingsRoutes } from "./routes-settings.js";
import { registerUploadRoutes } from "./routes-uploads.js";
import type { TerminalSessionManager } from "./session-manager.js";

export interface TerminalRouteDeps {
  ctx: PluginContext;
  log: TerminalLogger;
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
  registerHistoryRoutes(router, deps, json);
}
