import type { FeatureLogger } from "../shared/logger.js";
import type { FeatureContext } from "../types.js";
import type { HealthRecorder } from "./managers/health-types.js";
import type { MetricsPoller } from "./poller.js";
import type { HostMetricsRepository } from "./repository.js";
import type { MetricsSessions } from "./sessions.js";
import type { SavedUpdates } from "./widgets/updates.js";

export interface RouteDeps {
  ctx: FeatureContext;
  log: FeatureLogger;
  poller: MetricsPoller;
  sessions: MetricsSessions;
  repository: HostMetricsRepository;
  updates: SavedUpdates;
  recordHealth: HealthRecorder;
}
