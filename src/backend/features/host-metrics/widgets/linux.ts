import type { Client } from "ssh2";
import { execCommand } from "../../../hosts/commands.js";
import {
  buildSampleScript,
  posixScript,
  sampleSections,
  type SampleFact,
  type SamplePart,
} from "../../../hosts/scripts/index.js";
import type {
  ServerMetrics,
  UpdateStatus,
} from "../../../../types/host-metrics/metrics.js";
import type { SwapMetrics } from "../../../../types/host-metrics/swap.js";
import { parseSwapMeminfo } from "../../../../types/host-metrics/swap.js";
import type {
  FirewallMetrics,
  PortsMetrics,
} from "../../../../types/host-metrics/stats-widgets.js";
import type { MetricsState } from "../state.js";
import { readCpu } from "./cpu-collector.js";
import { readDisk } from "./disk-collector.js";
import { wantsCard, type HostFacts, type MetricsNeeds } from "./facts.js";
import { NO_FIREWALL, readFirewallMetrics } from "./firewall-collector.js";
import { GPU_SCRIPT, parseLiveGpuOutput } from "./gpu-collector.js";
import { readLogins } from "./login-stats-collector.js";
import { readMemory } from "./memory-collector.js";
import { readNetwork } from "./network-collector.js";
import {
  enrichPerformance,
  parsePerformance,
  type PerformanceGroup,
} from "./performance-collector.js";
import { readPorts } from "./ports-collector.js";
import { readProcesses } from "./processes-collector.js";
import { readSystem } from "./system-collector.js";
import { readTemperature } from "./temperature-collector.js";
import { readUptime } from "./uptime-collector.js";
import { readUpdates } from "./updates.js";

export interface CollectorTarget {
  client: Client;
  hostId: number;
  needs: MetricsNeeds;
  /** Cards the host's owner left on, which decide the hardware details. */
  groups: PerformanceGroup[];
  sudoPassword?: string;
  state: Pick<MetricsState, "rateSamples" | "facts">;
  excludedMounts: string[];
  monitoredMounts: Array<{ path: string; label?: string }>;
  defaultMount?: string | null;
}

/** Below the minute a poll may take, so a stuck disk still gives a sample. */
const SCRIPT_TIMEOUT_MS = 50_000;

/** Sections kept between polls, by the fact that prints them. */
const FACT_SECTIONS: Partial<Record<SampleFact, string[]>> = {
  cores: ["CORES"],
  cpu_hardware: ["LSCPU", "FREQ"],
  disk_hardware: ["BLOCK"],
  network_hardware: ["DNS", "ADDR", "LINKS"],
};

export function partsFor({ needs, groups }: CollectorTarget): Set<SamplePart> {
  const parts = new Set<SamplePart>();
  for (const id of ["processes", "temperature", "gpu"] as const) {
    if (wantsCard(needs, id)) parts.add(id);
  }
  if (wantsCard(needs, "disk")) parts.add("inodes");
  for (const id of ["cpu", "disk"] as const) {
    if (wantsCard(needs, id) && groups.includes(id)) parts.add(id);
  }
  return parts;
}

/** Moves what a sample read about slow facts into the store. */
function keepFacts(
  facts: HostFacts,
  read: ReadonlySet<SampleFact>,
  text: Record<string, string>,
  now: number,
): void {
  for (const fact of read) {
    // Also when nothing came back, so a host that can't say is not asked
    // again on every poll.
    facts.at[fact] = now;
    for (const name of FACT_SECTIONS[fact] ?? []) {
      if (name in text) facts.sections[name] = text[name];
    }
  }
  if (read.has("login_stats") && "LAST" in text)
    facts.values.login_stats = readLogins(text, new Date(now));
  if (read.has("ports") && ("SS" in text || "NETSTAT" in text))
    facts.values.ports = readPorts(text);
  if (read.has("firewall")) facts.values.firewall = readFirewallMetrics(text);
  if (read.has("updates") && "UPDATES" in text)
    facts.values.updates = readUpdates(
      text.UPDATES,
      text.KERNEL ?? "",
      new Date(now),
    );
}

function readSwap(meminfo: string | undefined): SwapMetrics | null {
  try {
    return parseSwapMeminfo(meminfo ?? "");
  } catch {
    return null;
  }
}

/** Turns the sections of a sample into the numbers the cards show. */
export function readSample(
  target: Omit<CollectorTarget, "client">,
  text: Record<string, string>,
  now = Date.now(),
) {
  const { hostId, needs, groups, state } = target;
  const { rateSamples: samples } = state;
  const facts = state.facts.get(hostId);

  // First, so a restart is seen before the rates are worked out.
  const uptime = readUptime(text.UPTIME);
  if (samples.observeUptime(hostId, uptime.seconds))
    state.facts.restarted(hostId);

  const logins = (facts.values.login_stats ?? readLogins({})) as ReturnType<
    typeof readLogins
  >;

  const unavailable: ServerMetrics["unavailable"] = logins.noRecords
    ? { login_stats: "no_login_records" }
    : undefined;

  const sample = {
    ...(unavailable && { unavailable }),
    uptime,
    cpu: readCpu(
      { stat: text.STAT, load: text.LOAD, cores: facts.sections.CORES },
      hostId,
      samples.cpu,
      now,
    ),
    memory: readMemory(text.MEM, text.ARC),
    swap: readSwap(text.MEM),
    disk: readDisk(text, target),
    network: readNetwork(
      { addrs: text.ADDRS, states: text.STATES, netdev: text.NETDEV },
      hostId,
      samples.network,
      now,
    ),
    system: readSystem(text),
    processes: wantsCard(needs, "processes")
      ? readProcesses(text)
      : { total: null, running: null, top: [] },
    login_stats: logins,
    ports: (facts.values.ports ?? readPorts({})) as PortsMetrics,
    firewall: (facts.values.firewall ?? NO_FIREWALL) as FirewallMetrics,
    temperature: readTemperature(text),
    gpu: parseLiveGpuOutput(text.GPU ?? ""),
    updates: facts.values.updates as UpdateStatus | undefined,
  };

  if (text.OS === "Linux") {
    const shown = (group: PerformanceGroup) =>
      groups.includes(group) && wantsCard(needs, group);
    const { CPU, MEM, ...rest } = text;
    const { BLOCK, DNS, ADDR, LINKS, ...hardware } = facts.sections;
    const { result, sample: rates } = parsePerformance(
      {
        ...rest,
        ...hardware,
        ...(shown("cpu") && CPU !== undefined && { CPU }),
        ...(shown("memory") && MEM !== undefined && { MEM }),
        ...(shown("disk") && BLOCK !== undefined && { BLOCK }),
        ...(shown("network") && ADDR !== undefined && { DNS, ADDR, LINKS }),
      },
      "linux",
      samples.performance.get(hostId),
      now,
    );
    // The kept hardware can still list an interface that is gone.
    const present = new Set(
      (text.NETDEV ?? "").split("\n").map((line) => line.split(":")[0].trim()),
    );
    for (const name of Object.keys(result.adapters ?? {})) {
      if (!present.has(name)) delete result.adapters![name];
    }
    samples.performance.set(hostId, rates);
    enrichPerformance(sample, result);
  }
  return sample;
}

export type Collected = ReturnType<typeof readSample> &
  Pick<ServerMetrics, "unavailable" | "battery">;

/**
 * One sample with one command. Null when the host does not run POSIX sh, or
 * runs macOS or FreeBSD, which have their own script.
 */
export async function collectUnix(
  target: CollectorTarget,
): Promise<Collected | null> {
  const { client, hostId, needs, state } = target;
  const facts = state.facts.get(hostId);
  const due = state.facts.due(hostId, needs);
  // Slow, so the first sample does without it.
  if (!facts.answered) due.delete("updates");

  const { command, stdin } = posixScript(
    buildSampleScript({
      parts: partsFor(target),
      facts: due,
      mounts: target.monitoredMounts
        .map((mount) => mount.path.trim())
        .filter(Boolean),
      gpuScript: GPU_SCRIPT,
    }),
    due.has("firewall") && isOneLine(target.sudoPassword)
      ? target.sudoPassword
      : "",
  );
  let stdout = "";
  try {
    ({ stdout } = await execCommand(
      client,
      command,
      SCRIPT_TIMEOUT_MS,
      stdin,
      true,
    ));
  } catch (error) {
    if (facts.answered) throw error;
  }
  const text = sampleSections(stdout);
  const os = text.OS ?? "";
  // These have their own script, which the caller runs next.
  const own = os === "Darwin" ? "darwin" : os === "FreeBSD" ? "freebsd" : null;
  if (own) facts.platform = own;
  if (!os || own || /^(MINGW|MSYS|CYGWIN)/.test(os)) {
    if (facts.answered) throw new Error("The host sent no metrics");
    return null;
  }
  facts.answered = true;
  const now = Date.now();
  keepFacts(facts, due, text, now);
  return readSample(target, text, now);
}

export function isOneLine(value: string | undefined): value is string {
  return !!value && !/[\r\n\0]/.test(value);
}
