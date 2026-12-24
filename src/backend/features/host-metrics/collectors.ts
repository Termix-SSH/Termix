import type { FeatureContext } from "../types.js";
import { type FeatureLogger } from "../shared/logger.js";
import { getErrorMessage } from "../../utils/error-message.js";

const COLLECTORS_SERVICE = "host-metrics.collectors";

/**
 * The "host-metrics.collectors" service, version 1. Another plugin provides
 * it under its own provider name (manifest `provides[].names`) to add data
 * to every sample. It runs on the sample's SSH connection, as the host's
 * owner, and its result lands in the snapshot under `extra[<name>]`. A
 * collector that throws is skipped for that sample.
 */
interface MetricsCollectorV1 {
  /** Collectors run in their own process, so they connect to the host themselves. */
  collect: (hostId: number) => Promise<unknown>;
}

export class CollectorRegistry {
  constructor(
    private readonly services: Pick<
      FeatureContext["services"],
      "get" | "providers"
    >,
    private readonly log: FeatureLogger,
  ) {}

  async run(
    hostId: number,
    ownerUserId: string,
  ): Promise<Record<string, unknown>> {
    const results: Record<string, unknown> = {};
    for (const provider of await this.services.providers(COLLECTORS_SERVICE)) {
      if (!provider) continue;
      try {
        const collector = await this.services.get<Partial<MetricsCollectorV1>>(
          COLLECTORS_SERVICE,
          { provider, userId: ownerUserId },
        );
        if (typeof collector.collect !== "function") continue;
        results[provider] = await collector.collect(hostId);
      } catch (error) {
        this.log.debug(`Metrics collector ${provider} failed`, {
          hostId,
          error: getErrorMessage(error),
        });
      }
    }
    return results;
  }
}
