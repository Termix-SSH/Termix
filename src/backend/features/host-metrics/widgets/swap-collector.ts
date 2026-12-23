import type { Client } from "ssh2";
import { execCommand, type HostPlatform } from "../../../hosts/commands.js";
import {
  parseSwapMeminfo,
  type SwapMetrics,
} from "../../../../types/host-metrics/swap.js";
import { type FeatureLogger } from "../../shared/logger.js";

export async function collectSwapMetrics(
  client: Client,
  platform: HostPlatform,
  log: FeatureLogger,
): Promise<SwapMetrics | null> {
  if (platform !== "linux") return null;
  try {
    const { stdout, code } = await execCommand(client, "cat /proc/meminfo");
    if (code !== 0) throw new Error(`Swap collection exited with code ${code}`);
    return parseSwapMeminfo(stdout);
  } catch (error) {
    log.warn("Swap metrics unavailable", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
