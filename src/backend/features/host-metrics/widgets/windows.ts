/** Reads the sample of a Windows host (hosts/scripts/sample-windows.ts). */
import { execPowerShell } from "../../../hosts/commands.js";
import {
  buildWindowsScript,
  filterExcludedFilesystems,
  sampleSections,
  type DiskFilesystem,
  type SampleFact,
} from "../../../hosts/scripts/index.js";
import type {
  ServerMetrics,
  UpdateStatus,
} from "../../../../types/host-metrics/metrics.js";
import type {
  FirewallMetrics,
  GpuMetrics,
  ListeningPort,
  PortsMetrics,
} from "../../../../types/host-metrics/stats-widgets.js";
import type { SwapMetrics } from "../../../../types/host-metrics/swap.js";
import { formatUptime, humanBytes, kibToGiB, toFixedNum } from "../util.js";
import { applyDefaultMount, headline } from "./disk-collector.js";
import { wantsCard, type HostFacts } from "./facts.js";
import { NVIDIA_QUERY, parseNvidiaSmiOutput } from "./gpu-collector.js";
import {
  partsFor,
  readSample,
  type Collected,
  type CollectorTarget,
} from "./linux.js";
import { counterRate, type NetworkCounters } from "./network-collector.js";
import {
  enrichPerformance,
  windowsPerformance,
  type PerformanceGroup,
} from "./performance-collector.js";
import {
  normalizeSensor,
  summarizeSensors,
  type TemperatureMetrics,
} from "./temperature-collector.js";

const SCRIPT_TIMEOUT_MS = 50_000;
const TOP = 10;
const MIB = 1024 * 1024;

type Row = Record<string, unknown>;

function parse(text: string | undefined): Row | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? (value as Row) : null;
  } catch {
    return null;
  }
}

/** A list, also where PowerShell printed its only item on its own. */
function rows(value: unknown): Row[] {
  const list = Array.isArray(value) ? value : [value];
  return list.filter((row): row is Row => !!row && typeof row === "object");
}

function count(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function readMemory(mem: Row | null): Collected["memory"] {
  const totalKb = count(mem?.totalKb);
  const freeKb = count(mem?.freeKb);
  if (!totalKb || freeKb === null || freeKb > totalKb)
    return { percent: null, usedGiB: null, totalGiB: null };
  const usedKb = totalKb - freeKb;
  return {
    percent: toFixedNum((usedKb / totalKb) * 100, 0),
    usedGiB: toFixedNum(kibToGiB(usedKb), 2),
    totalGiB: toFixedNum(kibToGiB(totalKb), 2),
  };
}

/** The page files, which is what Windows swaps to. */
function readSwap(mem: Row | null): SwapMetrics | null {
  if (!mem?.pagefile) return null;
  const files = rows(mem.pagefile);
  const total = files.reduce((sum, f) => sum + (count(f.mb) ?? 0), 0) * MIB;
  const used = Math.min(
    total,
    files.reduce((sum, f) => sum + (count(f.used) ?? 0), 0) * MIB,
  );
  return {
    totalBytes: total,
    usedBytes: used,
    freeBytes: total - used,
    percent: total === 0 ? null : (used / total) * 100,
  };
}

function readDisk(
  disks: Row | null,
  target: Omit<CollectorTarget, "client">,
): Collected["disk"] {
  const list: DiskFilesystem[] = rows(disks?.disks).flatMap((disk) => {
    const total = count(disk.total);
    const free = count(disk.free);
    const drive = String(disk.drive ?? "");
    if (!drive || !total || free === null) return [];
    const used = Math.max(0, total - free);
    return [
      {
        filesystem: drive,
        type: String(disk.type ?? ""),
        mount: drive,
        percent: toFixedNum((used / total) * 100, 0),
        usedHuman: humanBytes(used),
        totalHuman: humanBytes(total),
        availableHuman: humanBytes(free),
        usedBytes: used,
        totalBytes: total,
        availableBytes: free,
      },
    ];
  });
  const shown = filterExcludedFilesystems(list, target.excludedMounts);
  const system = shown.find((fs) => fs.mount.toUpperCase() === "C:");
  return applyDefaultMount(
    headline(shown, system ?? shown[0] ?? null),
    target.defaultMount,
  );
}

/**
 * Adapters with a way out first, then those with an address. History keeps the
 * bytes of the first one.
 */
function readNetwork(
  net: Row | null,
  { hostId, state }: Omit<CollectorTarget, "client">,
  now: number,
): Collected["network"] {
  const samples = state.rateSamples.network.counters;
  const rank = (a: Row) => (a.main ? 0 : a.ip ? 1 : 2);
  const adapters = rows(net?.adapters)
    .filter((adapter) => adapter.name)
    .sort((a, b) => rank(a) - rank(b));
  const counters = new Map<string, NetworkCounters>(
    adapters.map((a) => [
      String(a.name),
      { rx: String(a.rx ?? ""), tx: String(a.tx ?? "") },
    ]),
  );
  const previous = samples.get(hostId);
  const elapsed = previous ? (now - previous.timestamp) / 1000 : 0;
  if (counters.size > 0) samples.set(hostId, { counters, timestamp: now });
  return {
    interfaces: adapters.map((adapter) => {
      const name = String(adapter.name);
      const current = counters.get(name)!;
      const before = previous?.counters.get(name);
      return {
        name,
        ip: String(adapter.ip ?? ""),
        state: "UP",
        rxBytes: current.rx || null,
        txBytes: current.tx || null,
        rxRateBps: counterRate(before?.rx, current.rx, elapsed),
        txRateBps: counterRate(before?.tx, current.tx, elapsed),
      };
    }),
  };
}

function readProcesses(
  cpu: Row | null,
  proc: Row | null,
  totalKb: number | null,
): Collected["processes"] {
  return {
    total: count(cpu?.processes),
    // Windows has no running state.
    running: null,
    top: rows(proc?.top)
      .slice(0, TOP)
      .map((p) => ({
        pid: String(p.pid),
        ppid: String(p.ppid ?? ""),
        user: String(p.user ?? ""),
        cpu: String(count(p.cpu) ?? 0),
        mem: String(
          totalKb
            ? toFixedNum(((count(p.ws) ?? 0) / (totalKb * 1024)) * 100, 1)
            : 0,
        ),
        command: String(p.command ?? ""),
      })),
  };
}

/**
 * `netstat -ano`. The state column is in the system's language, so a TCP
 * socket is listening when it has no other end.
 */
export function readWindowsPorts(netstat: string, pids = ""): PortsMetrics {
  const names = new Map<number, string>();
  for (const line of pids.split("\n")) {
    const match = /^(\d+) (.+)$/.exec(line.trim());
    if (match) names.set(Number(match[1]), match[2]);
  }
  const ports: ListeningPort[] = [];
  for (const line of netstat.split("\n")) {
    const parts = line.trim().split(/\s+/);
    const protocol = parts[0]?.toLowerCase();
    if (protocol !== "tcp" && protocol !== "udp") continue;
    if (protocol === "tcp" && !parts[2]?.endsWith(":0")) continue;
    const local = /^\[?(.*?)\]?:(\d+)$/.exec(parts[1] ?? "");
    if (!local) continue;
    const pid = Number(parts[parts.length - 1]);
    ports.push({
      protocol,
      localAddress: local[1],
      localPort: Number(local[2]),
      ...(protocol === "tcp" && { state: "LISTEN" }),
      ...(pid > 0 && { pid }),
      ...(names.has(pid) && { process: names.get(pid) }),
    });
  }
  return {
    source: "netstat",
    ports: ports.sort((a, b) => a.localPort - b.localPort),
  };
}

export function readWindowsFirewall(firewall: Row | null): FirewallMetrics {
  const profiles = rows(firewall?.profiles);
  if (!profiles.length) return { type: "none", status: "unknown", chains: [] };
  const on = profiles.map((p) => p.enabled);
  let status: FirewallMetrics["status"] = "unknown";
  if (firewall?.stopped || on.every((value) => value === false))
    status = "inactive";
  else if (on.includes(true)) status = "active";
  return {
    type: "windows",
    status,
    chains: profiles.map((p) => ({
      name: String(p.name),
      policy: p.enabled === false ? "OFF" : p.block ? "DROP" : "ACCEPT",
      rules: [],
      ruleCount: count(p.rules) ?? 0,
    })),
  };
}

export function readWindowsTemperature(temp: Row | null): TemperatureMetrics {
  const sensors = rows(temp?.zones).flatMap((zone) => {
    const celsius = (count(zone.kelvin10) ?? 0) / 10 - 273.15;
    // Zones without a sensor report absolute zero or a fixed junk value.
    if (celsius <= 0 || celsius >= 150) return [];
    const label = String(zone.name ?? "")
      .split("\\")
      .pop()!
      .replace(/_\d+$/, "");
    return normalizeSensor(label || "Zone", celsius) ?? [];
  });
  return summarizeSensors("wmi", sensors);
}

type LoginRecord = Collected["login_stats"]["recentLogins"][number];

function loginRow(row: Row, status: LoginRecord["status"]): LoginRecord {
  const ip = String(row.ip ?? "");
  return {
    user: String(row.user ?? "") || "unknown",
    ip: !ip || ip === "-" || ip === "::1" || ip === "127.0.0.1" ? "local" : ip,
    time: String(row.time ?? "unknown"),
    status,
  };
}

/** A line of the OpenSSH event log. */
function sshRow(row: Row): LoginRecord | null {
  const match =
    /^(Accepted|Failed) \S+ for (?:invalid user )?(.+?) from (\S+) port/.exec(
      String(row.text ?? ""),
    );
  if (!match) return null;
  return {
    user: match[2],
    ip: match[3],
    time: String(row.time ?? "unknown"),
    status: match[1] === "Accepted" ? "success" : "failed",
  };
}

/** SSH logins from the OpenSSH log, console and remote desktop from Security. */
function readWindowsLogins(logins: Row): Collected["login_stats"] {
  const ssh = rows(logins.ssh).flatMap((row) => sshRow(row) ?? []);
  const all = [
    ...ssh,
    ...rows(logins.ok).map((row) => loginRow(row, "success")),
    ...rows(logins.failed)
      .map((row) => loginRow(row, "failed"))
      // A failed SSH password is in both logs, without the address in this one.
      .filter(
        (failed) =>
          failed.ip !== "local" ||
          !ssh.some(
            (other) =>
              other.status === "failed" &&
              Math.abs(Date.parse(other.time) - Date.parse(failed.time)) < 5000,
          ),
      ),
  ];
  // An administrator's sign in is logged twice, once for each of its tokens.
  const unique = [
    ...new Map(
      all.map((r) => [`${r.status} ${r.user} ${r.ip} ${r.time}`, r]),
    ).values(),
  ].sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));
  const successful = unique.filter((r) => r.status === "success");
  const addresses = new Set(
    unique.map((r) => r.ip).filter((ip) => ip !== "local" && ip !== "unknown"),
  );
  return {
    recentLogins: successful.slice(0, 10),
    failedLogins: unique.filter((r) => r.status === "failed").slice(0, 10),
    totalLogins: successful.length,
    uniqueIPs: addresses.size,
  };
}

/** NVIDIA cards from nvidia-smi, then the rest from the system's counters. */
function readWindowsGpu(
  nvidiaText = "",
  adapters: Row | null = null,
): GpuMetrics {
  const nvidia = parseNvidiaSmiOutput(nvidiaText);
  const first = nvidia.gpus.reduce((max, g) => Math.max(max, g.index + 1), 0);
  const others = rows(adapters?.cards).map((card, i) => {
    const used = count(card.used);
    const total = count(card.total) || null;
    const busy = count(card.busy);
    return {
      index: first + i,
      uuid: String(card.id),
      name: String(card.name),
      driverVersion: null,
      utilizationPercent: busy === null ? null : Math.min(100, busy),
      memoryUsedMiB: used === null ? null : toFixedNum(used / MIB, 0),
      memoryTotalMiB: total === null ? null : toFixedNum(total / MIB, 0),
      memoryPercent:
        used === null || total === null
          ? null
          : toFixedNum(Math.min(100, (used / total) * 100), 1),
      temperatureCelsius: null,
      powerDrawWatts: null,
      powerLimitWatts: null,
      fanPercent: null,
    };
  });
  if (!others.length) return nvidia;
  return {
    source: nvidia.gpus.length ? nvidia.source : "system",
    gpus: [...nvidia.gpus, ...others],
    processes: nvidia.processes,
  };
}

function keepFacts(
  facts: HostFacts,
  read: ReadonlySet<SampleFact>,
  text: Record<string, string>,
  now: number,
): void {
  for (const fact of read) facts.at[fact] = now;
  const wmi = parse(text.WMI);
  if (wmi) facts.values.wmi = wmi.allowed !== false;
  if (read.has("ports") && text.NETSTAT)
    facts.values.ports = readWindowsPorts(text.NETSTAT, text.PIDS);
  if (read.has("firewall"))
    facts.values.firewall = readWindowsFirewall(parse(text.FIREWALL));
  const logins = read.has("login_stats") ? parse(text.LOGINS) : null;
  if (logins) {
    facts.values.login_stats = readWindowsLogins(logins);
    facts.values.notes = {
      ...facts.values.notes,
      login_stats: logins.refused ? "needs_admin" : undefined,
    };
  }
  const updates = read.has("updates") ? parse(text.UPDATES) : null;
  if (updates)
    facts.values.updates = {
      pending: count(updates.pending),
      security: count(updates.security),
      rebootNeeded: typeof updates.reboot === "boolean" ? updates.reboot : null,
      checkedAt: new Date(now).toISOString(),
    } satisfies UpdateStatus;
}

/** Cards that stay empty on this host, and why. */
function windowsUnavailable(
  temperature: ReturnType<typeof parse>,
  sensors: Collected["temperature"],
  swap: Collected["swap"],
  { values }: HostFacts,
): NonNullable<Collected["unavailable"]> {
  const unavailable: NonNullable<Collected["unavailable"]> = {};
  if (temperature && !sensors.sensors.length)
    unavailable.temperature = temperature.refused ? "needs_admin" : "no_sensor";
  if (values.notes?.login_stats)
    unavailable.login_stats = values.notes.login_stats;
  // The page file is only known through WMI.
  if (!swap && values.wmi === false) unavailable.swap = "needs_admin";
  return unavailable;
}

function readWindowsSystem(
  host: ReturnType<typeof parse>,
): Collected["system"] {
  return {
    hostname: String(host?.hostname ?? "") || null,
    os: String(host?.os ?? "") || null,
    kernel: String(host?.kernel ?? "") || null,
    arch: String(host?.arch ?? "") || null,
    platform: "windows",
  };
}

/** Turns the sections of a Windows sample into the numbers the cards show. */
function readWindowsSample(
  target: Omit<CollectorTarget, "client">,
  text: Record<string, string>,
  now = Date.now(),
): Collected {
  const { hostId, needs, state } = target;
  const facts = state.facts.get(hostId);
  const host = parse(text.HOST);
  const cpu = parse(text.CPU);
  const mem = parse(text.MEM);
  const seconds = count(host?.uptime);

  // First, so a restart is seen before the rates are worked out.
  if (state.rateSamples.observeUptime(hostId, seconds))
    state.facts.restarted(hostId);

  const base = readSample(target, {}, now);
  const temperature = parse(text.TEMP);
  const sensors = readWindowsTemperature(temperature);
  const swap = readSwap(mem);
  const unavailable = windowsUnavailable(temperature, sensors, swap, facts);

  return {
    ...base,
    uptime: {
      seconds,
      formatted: seconds === null ? null : formatUptime(seconds),
    },
    cpu: {
      percent: toFixedNum(count(cpu?.percent), 0),
      cores: count(cpu?.cores) || null,
      // Windows keeps no load average.
      load: null,
    },
    memory: readMemory(mem),
    swap,
    disk: readDisk(parse(text.DISK), target),
    network: readNetwork(parse(text.NET), target, now),
    system: readWindowsSystem(host),
    processes: wantsCard(needs, "processes")
      ? readProcesses(cpu, parse(text.PROC), count(mem?.totalKb))
      : { total: null, running: null, top: [] },
    temperature: sensors,
    gpu: readWindowsGpu(text.NVIDIA, parse(text.ADAPTERS)),
    ...(Object.keys(unavailable).length > 0 && { unavailable }),
  };
}

/** One sample of a Windows host with one PowerShell script. */
export async function collectWindows(
  target: CollectorTarget,
): Promise<Collected> {
  const { client, hostId, needs, groups, state } = target;
  const facts = state.facts.get(hostId);
  const due = state.facts.due(hostId, needs);
  // Slow, so the first sample does without it.
  if (!facts.answered) due.delete("updates");
  const shown: PerformanceGroup[] = groups.filter((g) => wantsCard(needs, g));
  const performance = windowsPerformance(
    state.rateSamples.performance,
    hostId,
    shown,
  );
  const { stdout } = await execPowerShell(
    client,
    buildWindowsScript({
      parts: partsFor(target),
      facts: due,
      nvidia: NVIDIA_QUERY,
      performance: performance.script,
      wmi: facts.values.wmi,
    }),
    SCRIPT_TIMEOUT_MS,
    true,
  );
  const text = sampleSections(stdout);
  if (!text.HOST) throw new Error("The host sent no metrics");
  facts.answered = true;
  const now = Date.now();
  keepFacts(facts, due, text, now);
  const sample = readWindowsSample(target, text, now);
  enrichPerformance(sample, performance.read(text.PERF));
  // Counted from the process list, which is faster than asking the counters.
  const totals = parse(text.CPU);
  const { details } = sample.cpu as ServerMetrics["cpu"];
  if (details)
    Object.assign(details, {
      processes: count(totals?.processes),
      threads: count(totals?.threads),
      handles: count(totals?.handles),
      uptimeSeconds: sample.uptime.seconds,
    });
  return sample;
}
