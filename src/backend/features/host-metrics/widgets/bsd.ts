/** Reads the sample of a Mac or FreeBSD host (hosts/scripts/sample-bsd.ts). */
import { execCommand } from "../../../hosts/commands.js";
import {
  buildBsdScript,
  filterExcludedFilesystems,
  mergeMonitoredFilesystems,
  posixScript,
  sampleSections,
  selectPrimaryFilesystem,
  type DiskFilesystem,
  type SampleFact,
} from "../../../hosts/scripts/index.js";
import type {
  CardNote,
  CpuDetails,
  MemoryDetails,
  PhysicalDisk,
  UpdateStatus,
} from "../../../../types/host-metrics/metrics.js";
import type {
  FirewallChain,
  FirewallMetrics,
  GpuDevice,
  GpuMetrics,
  ListeningPort,
  PortsMetrics,
} from "../../../../types/host-metrics/stats-widgets.js";
import type { SwapMetrics } from "../../../../types/host-metrics/swap.js";
import { formatUptime, humanBytes, kibToGiB, toFixedNum } from "../util.js";
import { parseDarwinCpuUsageLine } from "./cpu-collector.js";
import {
  applyDefaultMount,
  headline,
  parseDarwinMountTypes,
} from "./disk-collector.js";
import { wantsCard, type HostFacts } from "./facts.js";
import { NVIDIA_QUERY, parseNvidiaSmiOutput } from "./gpu-collector.js";
import {
  isOneLine,
  partsFor,
  readSample,
  type Collected,
  type CollectorTarget,
} from "./linux.js";
import { logTime, readLogins } from "./login-stats-collector.js";
import {
  counterRate,
  parseDarwinIfconfig,
  type NetworkCounters,
} from "./network-collector.js";
import {
  buildPerformanceScript,
  enrichPerformance,
  parsePerformance,
  type PerformanceGroup,
} from "./performance-collector.js";
import { normalizeSensor, summarizeSensors } from "./temperature-collector.js";

export type BsdPlatform = "darwin" | "freebsd";
type Sections = Record<string, string>;

const SCRIPT_TIMEOUT_MS = 50_000;
const TOP = 10;
const COMMAND_LENGTH = 50;
const MIB = 1024 * 1024;
const PORT_LIMIT = 500;

const lines = (value = "") => value.split("\n").filter((line) => line.trim());
const words = (line: string) => line.trim().split(/\s+/);

/** `sysctl name ...` output, "name: value" on each line. */
function sysctls(text = ""): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of text.split("\n")) {
    const at = line.indexOf(":");
    if (at > 0) values.set(line.slice(0, at), line.slice(at + 1).trim());
  }
  return values;
}

function uptimeSeconds(text: Sections): number | null {
  const boot = /sec = (\d+)/.exec(text.BOOT ?? "")?.[1];
  const now = Number(text.NOW);
  return boot && now ? Math.max(0, now - Number(boot)) : null;
}

/** FreeBSD ticks: user, nice, system, interrupt, idle. */
function ticks(values: number[]) {
  return values.length === 5 && values.every(Number.isFinite)
    ? { total: values.reduce((a, b) => a + b, 0), idle: values[4] }
    : null;
}

function busy(
  before: { total: number; idle: number } | undefined | null,
  after: { total: number; idle: number },
): number | null {
  if (!before) return null;
  const total = after.total - before.total;
  const idle = after.idle - before.idle;
  if (total <= 0 || idle < 0 || idle > total) return null;
  return ((total - idle) / total) * 100;
}

function readCpu(
  text: Sections,
  platform: BsdPlatform,
  { hostId, state }: Omit<CollectorTarget, "client">,
  now: number,
): Collected["cpu"] {
  const cores = Number(text.CORES);
  const load = (text.LOAD?.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  let percent: number | null = null;
  if (platform === "darwin") {
    percent = parseDarwinCpuUsageLine(text.TOP ?? "")?.percent ?? null;
  } else {
    const current = ticks(words(text.CPTIME ?? "").map(Number));
    if (current) {
      percent = busy(state.rateSamples.cpu.get(hostId), current);
      state.rateSamples.cpu.set(hostId, { ...current, timestamp: now });
    }
  }
  return {
    percent: toFixedNum(percent, 0),
    cores: cores > 0 ? cores : null,
    load: load.length === 3 ? (load as [number, number, number]) : null,
  };
}

/** vm_stat's page counts, in bytes. */
function vmStat(text = ""): Map<string, number> {
  const page = Number(/page size of (\d+) bytes/.exec(text)?.[1] ?? 4096);
  const values = new Map<string, number>();
  for (const line of text.split("\n")) {
    const match = /^"?([^:"]+)"?:\s*(\d+)\./.exec(line);
    if (match) values.set(match[1], Number(match[2]) * page);
  }
  return values;
}

interface MemoryBytes {
  total: number;
  used: number;
  arc: number;
}

/** Null when the host did not answer. */
function memoryBytes(
  text: Sections,
  platform: BsdPlatform,
): MemoryBytes | null {
  if (platform === "darwin") {
    const total = Number(text.MEMSIZE);
    const pages = vmStat(text.VM);
    const active = pages.get("Pages active");
    const wired = pages.get("Pages wired down");
    if (!total || active === undefined || wired === undefined) return null;
    const compressed = pages.get("Pages occupied by compressor") ?? 0;
    return {
      total,
      used: Math.min(total, active + wired + compressed),
      arc: 0,
    };
  }
  const values = sysctls(text.SYS);
  const number = (name: string) => Number(values.get(name) ?? NaN);
  const page = number("hw.pagesize");
  const total = number("vm.stats.vm.v_page_count") * page;
  const free =
    (number("vm.stats.vm.v_free_count") +
      number("vm.stats.vm.v_inactive_count")) *
    page;
  if (!total || !Number.isFinite(free) || free > total) return null;
  // ZFS gives back its cache down to the minimum when memory runs low.
  const spare =
    number("kstat.zfs.misc.arcstats.size") -
    number("kstat.zfs.misc.arcstats.c_min");
  const arc = spare > 0 ? Math.min(spare, total - free) : 0;
  return { total, used: total - free - arc, arc };
}

function readMemory(memory: MemoryBytes | null): Collected["memory"] {
  if (!memory) return { percent: null, usedGiB: null, totalGiB: null };
  const { total, used, arc } = memory;
  return {
    percent: toFixedNum((used / total) * 100, 0),
    usedGiB: toFixedNum(kibToGiB(used / 1024), 2),
    totalGiB: toFixedNum(kibToGiB(total / 1024), 2),
    ...(arc > 0 && { arcKb: Math.floor(arc / 1024) }),
  };
}

function swapOf(total: number, used: number): SwapMetrics {
  return {
    totalBytes: total,
    usedBytes: used,
    freeBytes: Math.max(0, total - used),
    percent: total === 0 ? null : (used / total) * 100,
  };
}

/** `sysctl vm.swapusage` on a Mac, `swapinfo -k` on FreeBSD. */
function readBsdSwap(
  text: string | undefined,
  platform: BsdPlatform,
): SwapMetrics | null {
  if (text === undefined) return null;
  if (platform === "darwin") {
    const size = (name: string) => {
      const match = new RegExp(`${name} = ([\\d.]+)([KMG])`).exec(text);
      if (!match) return null;
      const unit = { K: 1024, M: MIB, G: 1024 * MIB }[match[2] as "K"];
      return Math.round(Number(match[1]) * unit);
    };
    const total = size("total");
    const used = size("used");
    return total === null || used === null ? null : swapOf(total, used);
  }
  if (!text.startsWith("Device")) return null;
  let total = 0;
  let used = 0;
  for (const line of lines(text).slice(1)) {
    const [device, blocks, taken] = words(line);
    if (device === "Total") continue;
    total += Number(blocks) * 1024 || 0;
    used += Number(taken) * 1024 || 0;
  }
  return swapOf(total, used);
}

const SKIP_TYPE =
  /^(devfs|autofs|fdescfs|procfs|linprocfs|linsysfs|nullfs|tmpfs)$/;
const SKIP_MOUNT =
  /^\/(System\/Volumes\/(VM|Preboot|Update|xarts|iSCPreboot|Hardware)|System\/Library\/AssetsV2|private\/var\/run\/com\.apple\.[^/]+)(\/|$)/;

/** Rows of `df -ik`, which has sizes and inodes on macOS and FreeBSD. */
function parseBsdDf(
  output = "",
  types: Map<string, string> = new Map(),
): DiskFilesystem[] {
  return output.split("\n").flatMap((line) => {
    const match =
      /^(.+?)(?<!\s)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+\d+%\s+(\d+)\s+(\d+)\s+(?:\d+%|-)\s+(\/.*)$/.exec(
        line.trim(),
      );
    if (!match) return [];
    const [, filesystem, blocks, taken, left, iused, ifree, mount] = match;
    const type = types.get(mount) ?? "";
    const total = Number(blocks) * 1024;
    if (!total || SKIP_TYPE.test(type) || SKIP_MOUNT.test(mount)) return [];
    const used = Number(taken) * 1024;
    const available = Math.max(0, Number(left)) * 1024;
    const inodes = Number(iused) + Number(ifree);
    return [
      {
        filesystem,
        type,
        mount,
        // Volumes that share a pool all report its size, so the share is of
        // what this one uses and can still get, like df's Capacity column.
        percent: toFixedNum((used / (used + available || total)) * 100, 0),
        usedHuman: humanBytes(used),
        totalHuman: humanBytes(total),
        availableHuman: humanBytes(available),
        usedBytes: used,
        totalBytes: total,
        availableBytes: available,
        ...(inodes > 0 && {
          inodesTotal: inodes,
          inodesUsed: Number(iused),
          inodesPercent: toFixedNum((Number(iused) / inodes) * 100, 0),
        }),
      },
    ];
  });
}

function readDisk(
  text: Sections,
  target: Omit<CollectorTarget, "client">,
): Collected["disk"] {
  const types = parseDarwinMountTypes(text.MOUNT ?? "");
  const monitored = target.monitoredMounts.filter((entry) =>
    Boolean(entry.path.trim()),
  );
  const shown = filterExcludedFilesystems(
    mergeMonitoredFilesystems(
      parseBsdDf(text.DF, types),
      monitored,
      monitored.map(
        (_entry, i) => parseBsdDf(text[`DF:${i}`], types)[0] ?? null,
      ),
    ),
    target.excludedMounts,
  );
  return applyDefaultMount(
    headline(shown, selectPrimaryFilesystem(shown)),
    target.defaultMount,
  );
}

/** Byte counters from the link rows of `netstat -ibn`. */
function parseBsdNetstat(output = ""): Map<string, NetworkCounters> {
  const counters = new Map<string, NetworkCounters>();
  for (const line of output.split("\n")) {
    const parts = words(line);
    if (parts.length < 9 || !parts[2].startsWith("<Link")) continue;
    // A star marks an interface that is down.
    const name = parts[0].replace(/\*$/, "");
    // Interfaces without a hardware address have one column less, so the
    // counters are found from the end.
    if (name !== "lo0" && !counters.has(name))
      counters.set(name, {
        rx: parts[parts.length - 5],
        tx: parts[parts.length - 2],
      });
  }
  return counters;
}

/**
 * The adapter with the default route first, then those with an address.
 * Those with neither an address nor any traffic are left out.
 */
function readNetwork(
  text: Sections,
  { hostId, state }: Omit<CollectorTarget, "client">,
  now: number,
): Collected["network"] {
  const samples = state.rateSamples.network.counters;
  const found = parseDarwinIfconfig(text.IFCONFIG ?? "");
  const counters = parseBsdNetstat(text.NETSTAT);
  const main = /interface: (\S+)/.exec(text.ROUTE ?? "")?.[1];
  const previous = samples.get(hostId);
  const elapsed = previous ? (now - previous.timestamp) / 1000 : 0;
  if (counters.size > 0) samples.set(hostId, { counters, timestamp: now });
  const rank = (name: string, ip: string) => (name === main ? 0 : ip ? 1 : 2);
  return {
    interfaces: [...found]
      .filter(([name, { ip }]) => {
        const traffic = counters.get(name);
        return ip || Number(traffic?.rx) > 0 || Number(traffic?.tx) > 0;
      })
      .sort(([a, x], [b, y]) => rank(a, x.ip) - rank(b, y.ip))
      .map(([name, { ip, state: link }]) => {
        const current = counters.get(name);
        const before = previous?.counters.get(name);
        return {
          name,
          ip,
          state: link,
          rxBytes: current?.rx ?? null,
          txBytes: current?.tx ?? null,
          rxRateBps: counterRate(before?.rx, current?.rx, elapsed),
          txRateBps: counterRate(before?.tx, current?.tx, elapsed),
        };
      }),
  };
}

/** `ps` rows: pid, parent, user, CPU, memory, state and command. */
function readBsdProcesses(text: Sections): Collected["processes"] {
  // The idle loop of FreeBSD is not a process anyone looks for.
  const real = (command: string) => command.trim() !== "[idle]";
  if (text.PS === undefined) {
    const states = lines(text.STATES).filter((line) =>
      real(line.trim().replace(/^\S+\s+/, "")),
    );
    return {
      total: states.length || null,
      running: states.length
        ? states.filter((line) => line.trim().startsWith("R")).length
        : null,
      top: [],
    };
  }
  const rows = lines(text.PS).flatMap((line) => {
    const match =
      /^\s*(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+([\d.]+)\s+(\S+)\s+(.*)$/s.exec(
        line,
      );
    if (!match || !real(match[7])) return [];
    const [, pid, ppid, user, cpu, mem, state, command] = match;
    return [{ pid, ppid, user, cpu: Number(cpu), mem, state, command }];
  });
  return {
    total: rows.length || null,
    running: rows.length
      ? rows.filter((row) => row.state.startsWith("R")).length
      : null,
    top: rows
      .sort((a, b) => b.cpu - a.cpu || Number(b.mem) - Number(a.mem))
      .slice(0, TOP)
      .map((row) => ({
        pid: row.pid,
        ppid: row.ppid,
        user: row.user,
        cpu: String(row.cpu),
        mem: String(Number(row.mem)),
        state: row.state,
        command: row.command.trim().substring(0, COMMAND_LENGTH),
      })),
  };
}

export function readBsdTemperature(output = "") {
  const sensors = lines(output).flatMap((line) => {
    const match =
      /(?:dev\.|hw\.acpi\.thermal\.)([\w.]+)\.temperature:\s*(-?[\d.]+)C/.exec(
        line,
      );
    if (!match) return [];
    const celsius = Number(match[2]);
    if (celsius <= 0) return [];
    return normalizeSensor(match[1].replace(/\./g, ""), celsius) ?? [];
  });
  return summarizeSensors("sysctl", sensors);
}

function sorted(source: PortsMetrics["source"], found: ListeningPort[]) {
  const unique = new Map(
    found.map((p) => [`${p.protocol} ${p.localAddress} ${p.localPort}`, p]),
  );
  return {
    source,
    ports: [...unique.values()]
      .sort((a, b) => a.localPort - b.localPort)
      .slice(0, PORT_LIMIT),
  };
}

/**
 * FreeBSD's `sockstat -46l`. The last three columns are the protocol, the
 * local and the remote address.
 */
function parseSockstat(output = ""): PortsMetrics {
  const found = lines(output).flatMap((line): ListeningPort[] => {
    const parts = words(line);
    if (parts.length < 7) return [];
    const protocol = /^(tcp|udp)/.exec(parts[parts.length - 3])?.[1] as
      "tcp" | "udp" | undefined;
    const local = /^(.*):(\d+)$/.exec(parts[parts.length - 2]);
    if (!protocol || !local) return [];
    const pid = Number(parts[2]);
    return [
      {
        protocol,
        localAddress: local[1],
        localPort: Number(local[2]),
        ...(protocol === "tcp" && { state: "LISTEN" }),
        ...(pid > 0 && { pid, process: parts[1] }),
      },
    ];
  });
  return sorted("sockstat", found);
}

/**
 * A Mac's `netstat -an`, with the names `lsof -F pcPn` could see. The port is
 * after the last dot.
 */
function parseDarwinSockets(sockets = "", lsof = ""): PortsMetrics {
  const owners = new Map<string, { pid: number; process: string }>();
  let pid = 0;
  let process = "";
  let protocol = "";
  for (const line of lsof.split("\n")) {
    const value = line.slice(1);
    if (line[0] === "p") pid = Number(value);
    else if (line[0] === "c") process = value;
    else if (line[0] === "P") protocol = value.toLowerCase();
    else if (line[0] === "n" && !value.includes("->")) {
      const port = /:(\d+)$/.exec(value)?.[1];
      if (port) owners.set(`${protocol} ${port}`, { pid, process });
    }
  }
  const found = lines(sockets).flatMap((line): ListeningPort[] => {
    const parts = words(line);
    const kind = /^(tcp|udp)/.exec(parts[0] ?? "")?.[1] as
      "tcp" | "udp" | undefined;
    const local = /^(.*)\.(\d+)$/.exec(parts[3] ?? "");
    if (!kind || !local) return [];
    if (kind === "tcp" && parts[parts.length - 1] !== "LISTEN") return [];
    // A UDP socket with another end is a connection, not a listener.
    if (kind === "udp" && parts[4] !== "*.*") return [];
    return [
      {
        protocol: kind,
        localAddress: local[1],
        localPort: Number(local[2]),
        ...(kind === "tcp" && { state: "LISTEN" }),
        ...owners.get(`${kind} ${local[2]}`),
      },
    ];
  });
  return sorted("netstat", found);
}

const DAY = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/;

/**
 * `last` without seconds, in UTC: user, terminal, maybe an address, then
 * "Tue Dec 22 10:00", on FreeBSD with the year when it takes -y.
 */
function parseBsdLast(
  output = "",
  now = new Date(),
): Collected["login_stats"]["recentLogins"] {
  return lines(output).flatMap((line) => {
    const parts = words(line);
    const at = parts.findIndex((part) => DAY.test(part));
    if (at < 2 || /^(reboot|shutdown|boot|wtmp|utx)/.test(parts[0])) return [];
    const [month, day, ...rest] = parts.slice(at + 1);
    const year = /^\d{4}$/.test(rest[0] ?? "") ? rest.shift() : undefined;
    const clock = /^\d\d:\d\d/.exec(rest[0] ?? "")?.[0];
    if (!month || !day || !clock) return [];
    let time: string;
    if (year) {
      const date = new Date(`${month} ${day}, ${year} ${clock} +0000`);
      time = isNaN(date.getTime()) ? "unknown" : date.toISOString();
    } else {
      time = logTime(`${month} ${day} ${clock}:00`, "+0000", now);
    }
    const from = at > 2 ? parts[2] : "";
    return [
      {
        user: parts[0],
        ip: !from || from.startsWith(":") ? "local" : from,
        time,
        status: "success" as const,
      },
    ];
  });
}

function readLoginStats(text: Sections, now: Date): Collected["login_stats"] {
  const successful = parseBsdLast(text.LAST, now);
  const failed = readLogins(
    { FAILED: text.FAILED ?? "", ZONE: text.ZONE ?? "" },
    now,
  ).failedLogins;
  const addresses = new Set(
    [...successful, ...failed]
      .map((login) => login.ip)
      .filter((ip) => ip !== "local" && ip !== "unknown"),
  );
  return {
    recentLogins: successful.slice(0, 10),
    failedLogins: failed,
    totalLogins: successful.length,
    uniqueIPs: addresses.size,
  };
}

const chain = (
  name: string,
  on: boolean,
  ruleCount?: number,
): FirewallChain => ({
  name,
  policy: on ? "ON" : "OFF",
  rules: [],
  ...(ruleCount !== undefined && { ruleCount }),
});

/** What the PF section says, when it could be read. */
function packetFilter(output = ""): FirewallChain | null {
  const status = /Status: (\w+)/.exec(output)?.[1];
  if (!status) return null;
  const rules = Number(/^rules (\d+)/m.exec(output)?.[1] ?? 0);
  return chain("pf", status === "Enabled", rules);
}

interface BsdFirewall {
  type: FirewallMetrics["type"];
  chains: FirewallChain[];
  needsAdmin: boolean;
}

/** The Application Firewall and PF of a Mac. */
function readDarwinFirewall(
  text: Sections,
  pf: FirewallChain | null,
): BsdFirewall {
  const chains: FirewallChain[] = [];
  let type: FirewallMetrics["type"] = "none";
  const state = /Firewall is (enabled|disabled)/i.exec(text.ALF ?? "")?.[1];
  if (state) {
    chains.push(chain("Application Firewall", state === "enabled"));
    type = "alf";
  }
  if (pf) {
    chains.push(pf);
    if (type === "none" || (pf.policy === "ON" && state !== "enabled"))
      type = "pf";
  }
  return { type, chains, needsAdmin: false };
}

/** PF and ipfw of a FreeBSD host, going by which modules are loaded. */
function readFreebsdFirewall(
  text: Sections,
  pf: FirewallChain | null,
): BsdFirewall {
  const chains: FirewallChain[] = [];
  let type: FirewallMetrics["type"] = "none";
  const hasPf = lines(text.LOADED).includes("pf");
  const ipfw = /^ipfw (\d)/m.exec(text.LOADED ?? "")?.[1];
  if (pf) chains.push(pf);
  if (ipfw !== undefined) {
    const rules = /^\d+$/.test(text.IPFW ?? "") ? Number(text.IPFW) : 0;
    chains.push(chain("ipfw", ipfw === "1", rules || undefined));
  }
  if (chains.length) type = pf?.policy === "ON" || !ipfw ? "pf" : "ipfw";
  // Neither is loaded, so nothing filters.
  else if (!hasPf && text.LOADED !== undefined) type = "pf";
  // PF is loaded but only root may ask it.
  return { type, chains, needsAdmin: !pf && hasPf && !chains.length };
}

function readBsdFirewall(
  text: Sections,
  platform: BsdPlatform,
): { firewall: FirewallMetrics; needsAdmin: boolean } {
  const read = platform === "darwin" ? readDarwinFirewall : readFreebsdFirewall;
  const { type, chains, needsAdmin } = read(text, packetFilter(text.PF));
  let status: FirewallMetrics["status"] = "unknown";
  if (type !== "none")
    status = chains.some((c) => c.policy === "ON") ? "active" : "inactive";
  return { firewall: { type, status, chains }, needsAdmin };
}

interface Adapter {
  name: string;
  memoryMiB: number | null;
  nvidia: boolean;
}

/** `system_profiler SPDisplaysDataType -json`. */
export function parseDarwinDisplays(output = ""): Adapter[] {
  try {
    const list = JSON.parse(output)?.SPDisplaysDataType;
    if (!Array.isArray(list)) return [];
    return list.flatMap((card) => {
      const name = String(card?.sppci_model ?? card?._name ?? "");
      const vram = /^(\d+) ([MG])B/.exec(
        String(card?.spdisplays_vram ?? card?.spdisplays_vram_shared ?? ""),
      );
      return name
        ? [
            {
              name,
              memoryMiB: vram
                ? Number(vram[1]) * (vram[2] === "G" ? 1024 : 1)
                : null,
              nvidia: /nvidia/i.test(name),
            },
          ]
        : [];
    });
  } catch {
    return [];
  }
}

/** The display adapters in `pciconf -lv`. */
export function parsePciconf(output = ""): Adapter[] {
  return output
    .split(/\n(?=\S)/)
    .filter((block) => /class=0x03/.test(block))
    .map((block) => {
      const value = (name: string) =>
        new RegExp(`^\\s+${name}\\s+= '([^']*)'`, "m").exec(block)?.[1];
      const vendor = value("vendor");
      const device = value("device");
      return {
        name:
          [vendor, device].filter(Boolean).join(" ") ||
          block.split("@")[0].trim(),
        memoryMiB: null,
        nvidia: /vendor=0x10de|chip=0x[0-9a-f]{4}10de/.test(block),
      };
    });
}

/** NVIDIA cards with readings, then the others by name. */
function readGpu(text: Sections, adapters: Adapter[] = []): GpuMetrics {
  const nvidia = parseNvidiaSmiOutput(text.NVIDIA ?? "");
  const first = nvidia.gpus.reduce((max, g) => Math.max(max, g.index + 1), 0);
  const others = adapters
    .filter((adapter) => !adapter.nvidia || !nvidia.gpus.length)
    .map((adapter, i): GpuDevice => ({
      index: first + i,
      uuid: `adapter-${i}`,
      name: adapter.name,
      driverVersion: null,
      utilizationPercent: null,
      memoryUsedMiB: null,
      memoryTotalMiB: adapter.memoryMiB,
      memoryPercent: null,
      temperatureCelsius: null,
      powerDrawWatts: null,
      powerLimitWatts: null,
      fanPercent: null,
    }));
  if (!others.length) return nvidia;
  return {
    source: nvidia.gpus.length ? nvidia.source : "system",
    gpus: [...nvidia.gpus, ...others],
    processes: nvidia.processes,
  };
}

export function readBsdBattery(
  text: Sections,
  platform: BsdPlatform,
): Collected["battery"] {
  if (platform === "darwin") {
    const line = (text.BATTERY ?? "")
      .split("\n")
      .find((part) => part.includes("InternalBattery"));
    const match = /\t(\d+)%;([^;]+);/.exec(line ?? "");
    if (!match) return undefined;
    return {
      percent: Number(match[1]),
      charging: match[2].trim() !== "discharging",
    };
  }
  const values = sysctls(text.SYS);
  const percent = Number(values.get("hw.acpi.battery.life") ?? -1);
  if (percent < 0 || percent > 100) return undefined;
  return { percent, charging: values.get("hw.acpi.acline") === "1" };
}

function readUpdates(
  text: Sections,
  platform: BsdPlatform,
  now: Date,
): UpdateStatus | undefined {
  const checkedAt = now.toISOString();
  if (platform === "darwin") {
    if (!/^\d+$/.test(text.UPDATES ?? "")) return undefined;
    return {
      pending: Number(text.UPDATES),
      security: null,
      rebootNeeded: null,
      checkedAt,
    };
  }
  const value = (name: string) =>
    new RegExp(`^${name}=(.+)$`, "m").exec(text.UPDATES ?? "")?.[1].trim();
  const count = (name: string) => {
    const found = value(name);
    return found === undefined ? null : Number(found);
  };
  const installed = value("installed");
  return {
    pending: count("pending"),
    security: count("security"),
    // The kernel on disk is not the one that runs.
    rebootNeeded: installed && text.KERNEL ? installed !== text.KERNEL : null,
    checkedAt,
  };
}

/** Processor, memory and adapters of a FreeBSD host, for the detail cards. */
function freebsdDetails(
  text: Sections,
  memory: MemoryBytes | null,
  processes: number | null,
  shown: (group: PerformanceGroup) => boolean,
  previous: Record<string, number[]> | undefined,
) {
  const values = sysctls(text.SYS);
  const number = (name: string) => {
    const found = Number(values.get(name) ?? NaN);
    return Number.isFinite(found) ? found : null;
  };
  const cores: Record<string, number[]> = {};
  const all = words(text.CPTIMES ?? "").map(Number);
  for (let i = 0; (i + 1) * 5 <= all.length; i++)
    cores[`cpu${i}`] = all.slice(i * 5, i * 5 + 5);

  const result: Parameters<typeof enrichPerformance>[1] = {};
  if (shown("cpu")) {
    const speed = number("dev.cpu.0.freq");
    const logical = Number(text.CORES) || null;
    result.cpu = {
      model: values.get("hw.model") || null,
      currentGHz: speed === null ? null : speed / 1000,
      baseGHz: null,
      maxGHz: null,
      sockets: null,
      physicalCores: null,
      logicalCores: logical,
      virtualization: null,
      l1Bytes: null,
      l2Bytes: null,
      l3Bytes: null,
      processes,
      threads: Number(text.THREADS) || null,
      handles: null,
      uptimeSeconds: uptimeSeconds(text),
      semantics: "freebsd",
    } satisfies CpuDetails;
    const names = Object.keys(cores);
    result.coreIds = names.map((name) => name.slice(3));
    result.perCore = names.map((name) => {
      const before = previous?.[name] && ticks(previous[name]);
      const current = ticks(cores[name]);
      return current ? busy(before, current) : null;
    });
  }
  if (shown("memory") && memory) {
    const page = number("hw.pagesize") ?? 0;
    const pages = (name: string) => {
      const found = number(name);
      return found === null ? null : found * page;
    };
    result.memory = {
      availableBytes: memory.total - memory.used,
      compressedBytes: null,
      committedBytes: null,
      commitLimitBytes: null,
      cachedBytes: pages("vm.stats.vm.v_inactive_count"),
      pagedPoolBytes: null,
      nonpagedPoolBytes: null,
      reclaimableSlabBytes: null,
      unreclaimableSlabBytes: null,
      wiredBytes: pages("vm.stats.vm.v_wire_count"),
      installedBytes: number("hw.realmem"),
      hardwareReservedBytes: null,
      speedMHz: null,
      slotsUsed: null,
      slotsTotal: null,
      memoryType: null,
      formFactor: null,
      semantics: "freebsd",
    } satisfies MemoryDetails;
  }
  if (shown("network") && text.IFCONFIG)
    result.adapters = parsePerformance(
      { IFCONFIG: text.IFCONFIG },
      "darwin",
    ).result.adapters;
  if (shown("disk") && text.GEOM) result.devices = parseGeom(text.GEOM);
  return { result, cores };
}

/** `geom disk list`. */
function parseGeom(output: string): PhysicalDisk[] {
  return output.split(/^Geom name: /m).flatMap((block) => {
    const id = block.split("\n")[0]?.trim();
    const value = (name: string) => {
      const found = new RegExp(`^\\s+${name}: (.+)$`, "m")
        .exec(block)?.[1]
        .trim();
      return found && found !== "(null)" ? found : null;
    };
    const size = Number(/^\d+/.exec(value("Mediasize") ?? "")?.[0]);
    // CD drives are not disks to watch.
    if (!id || !size || /^cd\d/.test(id)) return [];
    const rotation = value("rotationrate");
    return [
      {
        id,
        model: value("descr"),
        media: rotation === "0" ? "SSD" : Number(rotation) > 0 ? "HDD" : null,
        bus: null,
        capacityBytes: size,
        formattedBytes: null,
        system: null,
        pagefile: null,
        activePercent: null,
        readBps: null,
        writeBps: null,
        latencyMs: null,
      },
    ];
  });
}

function keepFacts(
  facts: HostFacts,
  read: ReadonlySet<SampleFact>,
  text: Sections,
  platform: BsdPlatform,
  now: number,
): void {
  for (const fact of read) facts.at[fact] = now;
  if (read.has("ports")) {
    if (text.SOCKSTAT !== undefined)
      facts.values.ports = parseSockstat(text.SOCKSTAT);
    if (text.SOCKETS !== undefined)
      facts.values.ports = parseDarwinSockets(text.SOCKETS, text.LSOF);
  }
  if (read.has("login_stats") && text.LAST !== undefined)
    facts.values.login_stats = readLoginStats(text, new Date(now));
  if (read.has("firewall")) {
    const { firewall, needsAdmin } = readBsdFirewall(text, platform);
    facts.values.firewall = firewall;
    facts.values.notes = {
      ...facts.values.notes,
      firewall: needsAdmin ? "needs_admin" : undefined,
    };
  }
  if (read.has("gpu_hardware"))
    facts.values.adapters =
      platform === "darwin"
        ? parseDarwinDisplays(text.DISPLAYS)
        : parsePciconf(text.PCI);
  if (read.has("updates") && text.UPDATES !== undefined)
    facts.values.updates = readUpdates(text, platform, new Date(now));
}

/** Cards that stay empty on this host, and why. */
function bsdUnavailable(
  needs: CollectorTarget["needs"],
  platform: BsdPlatform,
  temperature: Collected["temperature"],
  firewallNote: CardNote | undefined,
): NonNullable<Collected["unavailable"]> {
  const unavailable: NonNullable<Collected["unavailable"]> = {};
  if (wantsCard(needs, "temperature") && !temperature.sensors.length)
    unavailable.temperature =
      platform === "darwin" ? "mac_temperature" : "no_sensor";
  if (firewallNote) unavailable.firewall = firewallNote;
  return unavailable;
}

/** The kept list of interfaces only has those the card shows. */
function addDetails(
  sample: Collected,
  result: Parameters<typeof enrichPerformance>[1],
): void {
  for (const name of Object.keys(result.adapters ?? {})) {
    if (!sample.network.interfaces.some((i) => i.name === name))
      delete result.adapters![name];
  }
  enrichPerformance(sample, result);
}

/** The hardware details of the CPU, memory, disk and network cards. */
function addBsdDetails(
  sample: Collected,
  target: Omit<CollectorTarget, "client">,
  text: Sections,
  platform: BsdPlatform,
  memory: MemoryBytes | null,
  now: number,
): void {
  const { hostId, needs, groups, state } = target;
  const shown = (group: PerformanceGroup) =>
    groups.includes(group) && wantsCard(needs, group);
  const previous = state.rateSamples.performance.get(hostId);
  if (platform === "darwin") {
    const { VM, MEMSIZE, IFCONFIG, ...rest } = text;
    const { SYSCTL, MACDISKS, ...other } = rest;
    const { result, sample: rates } = parsePerformance(
      {
        ...other,
        ...(shown("cpu") && SYSCTL !== undefined && { SYSCTL }),
        ...(shown("memory") && VM !== undefined && { VM, MEMSIZE }),
        ...(shown("disk") && MACDISKS !== undefined && { MACDISKS }),
        ...(shown("network") && IFCONFIG !== undefined && { IFCONFIG }),
      },
      "darwin",
      previous,
      now,
    );
    state.rateSamples.performance.set(hostId, rates);
    addDetails(sample, result);
    return;
  }
  const { result, cores } = freebsdDetails(
    text,
    memory,
    readBsdProcesses(text).total,
    shown,
    previous?.cpu,
  );
  state.rateSamples.performance.set(hostId, {
    at: now,
    uptime: sample.uptime.seconds,
    cpu: cores,
    disks: {},
  });
  addDetails(sample, result);
}

/** Turns the sections of a sample into the numbers the cards show. */
function readBsdSample(
  target: Omit<CollectorTarget, "client">,
  text: Sections,
  platform: BsdPlatform,
  now = Date.now(),
): Collected {
  const { hostId, needs, state } = target;
  const facts = state.facts.get(hostId);
  const seconds = uptimeSeconds(text);

  // First, so a restart is seen before the rates are worked out.
  if (state.rateSamples.observeUptime(hostId, seconds))
    state.facts.restarted(hostId);

  const memory = memoryBytes(text, platform);
  const processes = readBsdProcesses(text);
  const temperature = readBsdTemperature(text.THERMAL);
  const unavailable = bsdUnavailable(
    needs,
    platform,
    temperature,
    facts.values.notes?.firewall,
  );
  const battery = readBsdBattery(text, platform);

  const sample: Collected = {
    ...readSample(target, {}, now),
    uptime: {
      seconds,
      formatted: seconds === null ? null : formatUptime(seconds),
    },
    cpu: readCpu(text, platform, target, now),
    memory: readMemory(memory),
    swap: readBsdSwap(text.SWAP, platform),
    disk: readDisk(text, target),
    network: readNetwork(text, target, now),
    system: {
      hostname: text.HOSTNAME || null,
      os: text.OSNAME || null,
      kernel: text.KERNEL || null,
      arch: text.ARCH || null,
      platform,
    },
    processes: wantsCard(needs, "processes")
      ? processes
      : { total: null, running: null, top: [] },
    temperature,
    gpu: readGpu(text, facts.values.adapters as Adapter[] | undefined),
    ...(battery && { battery }),
    ...(Object.keys(unavailable).length > 0 && { unavailable }),
  };

  addBsdDetails(sample, target, text, platform, memory, now);
  return sample;
}

/** One sample of a Mac or FreeBSD host with one script. */
export async function collectBsd(
  target: CollectorTarget,
  platform: BsdPlatform,
): Promise<Collected> {
  const { client, hostId, needs, groups, state } = target;
  const facts = state.facts.get(hostId);
  const due = state.facts.due(hostId, needs);
  // Slow, so the first sample does without it.
  if (!facts.answered) due.delete("updates");
  const shown = groups.filter((group) => wantsCard(needs, group));

  const { command, stdin } = posixScript(
    buildBsdScript({
      platform,
      parts: partsFor(target),
      facts: due,
      mounts: target.monitoredMounts
        .map((mount) => mount.path.trim())
        .filter(Boolean),
      nvidia: NVIDIA_QUERY,
      performance:
        platform === "darwin"
          ? buildPerformanceScript("darwin", shown)
          : undefined,
      disks: shown.includes("disk"),
    }),
    due.has("firewall") && isOneLine(target.sudoPassword)
      ? target.sudoPassword
      : "",
  );
  const { stdout } = await execCommand(
    client,
    command,
    SCRIPT_TIMEOUT_MS,
    stdin,
    true,
  );
  const text = sampleSections(stdout);
  if (!text.OS) throw new Error("The host sent no metrics");
  facts.answered = true;
  const now = Date.now();
  keepFacts(facts, due, text, platform, now);
  return readBsdSample(target, text, platform, now);
}
