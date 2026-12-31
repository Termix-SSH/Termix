import type { FeatureLogger } from "../shared/logger.js";
import type { FeatureContext } from "../types.js";
import type { HistoryRepository } from "./history-repository.js";
import type { TerminalSessionManager } from "./session-manager.js";

export interface TerminalRouteDeps {
  ctx: FeatureContext;
  log: FeatureLogger;
  sessionManager: TerminalSessionManager;
  history: HistoryRepository;
}
