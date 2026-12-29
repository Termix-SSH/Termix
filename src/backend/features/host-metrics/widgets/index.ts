import type { ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import type { Collected } from "./linux.js";

export {
  collectUnix,
  readSample,
  type CollectorTarget,
} from "./linux.js";
export { collectBsd } from "./bsd.js";
export type CollectedMetrics = Omit<Collected, "swap"> & {
  cpu: ServerMetrics["cpu"];
  memory: ServerMetrics["memory"];
  swap?: ServerMetrics["swap"];
  disk: ServerMetrics["disk"];
  network: ServerMetrics["network"];
  /** Results from other plugins' collectors, by collector id. */
  extra?: Record<string, unknown>;
};

export { collectWindows } from "./windows.js";
