import type { HostPlatform } from "../../../hosts/commands.js";
import { collectCpuMetrics } from "./cpu-collector.js";
import { collectDiskMetrics } from "./disk-collector.js";
import { wantsCard } from "./facts.js";
import { readSample, type Collected, type CollectorTarget } from "./linux.js";
import { collectMemoryMetrics } from "./memory-collector.js";
import { collectNetworkMetrics } from "./network-collector.js";
import {
  collectPerformance,
  enrichPerformance,
} from "./performance-collector.js";
import { collectProcessesMetrics } from "./processes-collector.js";
import { collectSystemMetrics } from "./system-collector.js";
import { collectUptimeMetrics } from "./uptime-collector.js";

export { collectUnix, type Collected, type CollectorTarget } from "./linux.js";
export { collectWindows } from "./windows.js";

/**
 * A sample of a Mac, one command after another so a small host is not hit all
 * at once. Anything else gives an empty sample. Linux goes through
 * `collectUnix()` and Windows through `collectWindows()`.
 */
export async function collectByCommands(
  target: CollectorTarget,
  platform: HostPlatform,
): Promise<Collected> {
  const { client, hostId, needs, groups, state } = target;
  const { rateSamples: samples } = state;
  const sample = readSample(target, {});
  if (platform !== "darwin") return sample;

  // First, so a restart is seen before the rates are worked out.
  sample.uptime = await collectUptimeMetrics(client, platform);
  samples.observeUptime(hostId, sample.uptime.seconds);
  sample.cpu = await collectCpuMetrics(client, platform);
  sample.memory = await collectMemoryMetrics(client, platform);
  sample.disk = await collectDiskMetrics(
    client,
    target.excludedMounts,
    target.monitoredMounts,
    platform,
    target.defaultMount,
  );
  sample.network = await collectNetworkMetrics(
    client,
    platform,
    hostId,
    samples.network,
  );
  if (wantsCard(needs, "processes"))
    sample.processes = await collectProcessesMetrics(client);
  sample.system = await collectSystemMetrics(client, platform);
  enrichPerformance(
    sample,
    await collectPerformance(
      client,
      platform,
      hostId,
      samples.performance,
      groups.filter((group) => wantsCard(needs, group)),
    ),
  );
  return sample;
}
