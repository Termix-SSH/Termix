import type { AdapterDetails } from "../../../../types/host-metrics/metrics.js";
import { availableKb } from "../../../hosts/scripts/index.js";
import {
  arr,
  difference,
  emptyAdapter,
  emptyCpu,
  emptyDisk,
  emptyMemory,
  json,
  numeric,
  scale,
  str,
  type PerformanceResult,
  type PerformanceSample,
} from "./performance-shared.js";
import { parseArcReclaimableBytes } from "./zfs-arc.js";

interface LinuxInput {
  sections: Record<string, string>;
  previous: PerformanceSample | undefined;
  sample: PerformanceSample;
  /** The host restarted, so its counters started again. */
  reboot: boolean;
}

function cacheBytes(v: unknown): number | null {
  if (typeof v !== "string") return numeric(v);
  const m = v.match(/^([\d.]+)\s*([KMG])?(?:i?B)?(?:\s|$)/i);
  return m
    ? scale(
        m[1],
        { K: 1024, M: 1048576, G: 1073741824 }[m[2]?.toUpperCase() ?? ""] ?? 1,
      )
    : null;
}

/** `name: value` lines; the first of a name wins. */
function cpuinfoFields(text: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^([^:]+):\s*(.*)/);
    if (m && !(m[1].trim() in fields)) fields[m[1].trim()] = m[2];
  }
  return fields;
}

function lscpuFields(text: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const row of arr(json(text)?.lscpu))
    fields[String(row.field).replace(/:$/, "")] = String(row.data);
  return fields;
}

function cpuDetails({ sections: s, sample }: LinuxInput) {
  const c = emptyCpu("linux");
  const fields = cpuinfoFields(s.CPU);
  const ls = lscpuFields(s.LSCPU);
  c.model = str(fields["model name"] ?? ls["Model name"] ?? fields.Processor);
  c.currentGHz = scale(fields["cpu MHz"], 0.001);
  c.baseGHz = scale(s.FREQ, 0.000001);
  c.sockets = numeric(ls["Socket(s)"]);
  c.logicalCores = numeric(ls["CPU(s)"]);
  const per = numeric(ls["Core(s) per socket"]);
  c.physicalCores = c.sockets != null && per != null ? c.sockets * per : null;
  c.virtualization = str(ls["Virtualization"])
    ? `hardware support: ${ls.Virtualization}`
    : null;
  const l1d = cacheBytes(ls["L1d cache"]);
  const l1i = cacheBytes(ls["L1i cache"]);
  c.l1Bytes = l1d != null && l1i != null ? l1d + l1i : null;
  c.l2Bytes = cacheBytes(ls["L2 cache"]);
  c.l3Bytes = cacheBytes(ls["L3 cache"]);
  const counts = s.COUNTS?.split(/\s+/);
  c.processes = numeric(counts?.[0]);
  c.threads = numeric(counts?.[1]);
  const handles = s.HANDLES?.split(/\s+/).map(numeric);
  c.handles =
    handles?.[0] != null && handles?.[1] != null && handles[0] >= handles[1]
      ? handles[0] - handles[1]
      : null;
  c.uptimeSeconds = sample.uptime;
  return c;
}

function readCores({ sections: s, previous, sample, reboot }: LinuxInput) {
  const coreIds: string[] = [];
  const perCore: Array<number | null> = [];
  for (const line of (s.STAT ?? "").split("\n")) {
    const p = line.trim().split(/\s+/);
    if (!/^cpu\d+$/.test(p[0]) || p.length < 5) continue;
    const ns = p.slice(1, 9).map(numeric);
    if (ns.some((n) => n == null)) continue;
    const values = ns as number[];
    sample.cpu[p[0]] = values;
    const delta = !reboot ? difference(values, previous?.cpu[p[0]]) : null;
    const total = delta?.reduce((a, b) => a + b, 0) ?? 0;
    const idle = delta ? delta[3] + (delta[4] ?? 0) : 0;
    coreIds.push(p[0].slice(3));
    perCore.push(total > 0 ? ((total - idle) / total) * 100 : null);
  }
  return { coreIds, perCore };
}

function readCpu(input: LinuxInput): PerformanceResult {
  return { cpu: cpuDetails(input), ...readCores(input) };
}

function readMemory({ sections: s }: LinuxInput): PerformanceResult {
  const m = emptyMemory("linux");
  const vals: Record<string, number> = {};
  for (const line of s.MEM.split("\n")) {
    const p = line.match(/^(\w+):\s+(\d+)\s+kB/);
    if (p) vals[p[1]] = Number(p[2]) * 1024;
  }
  const arc = s.ARC ? (parseArcReclaimableBytes(s.ARC) ?? 0) : 0;
  const available = availableKb((key) => vals[key]);
  m.availableBytes =
    available != null
      ? Math.min(vals.MemTotal ?? Infinity, available + arc)
      : null;
  m.committedBytes = vals.Committed_AS ?? null;
  m.commitLimitBytes = vals.CommitLimit ?? null;
  m.cachedBytes =
    vals.Cached != null && vals.Buffers != null
      ? vals.Cached + vals.Buffers + arc
      : null;
  m.reclaimableSlabBytes = vals.SReclaimable ?? null;
  m.unreclaimableSlabBytes = vals.SUnreclaim ?? null;
  return { memory: m };
}

/** The /proc/diskstats columns the rates are worked out from, by device. */
function diskCounters(text: string): Record<string, number[]> {
  const counters: Record<string, number[]> = {};
  for (const line of text.split("\n")) {
    const p = line.trim().split(/\s+/);
    if (p.length < 14) continue;
    const ns = [p[3], p[5], p[6], p[7], p[9], p[10], p[12]].map(numeric);
    if (ns.every((n) => n != null)) counters[p[2]] = ns as number[];
  }
  return counters;
}

function media(rota: unknown): string | null {
  if (rota === true || rota === 1) return "rotational";
  if (rota === false || rota === 0) return "non-rotational";
  return null;
}

function readDisks({
  sections: s,
  previous,
  sample,
  reboot,
}: LinuxInput): PerformanceResult {
  const blocks = arr(json(s.BLOCK)?.blockdevices).filter(
    (d) => d.type === "disk",
  );
  const counters = diskCounters(s.DISKSTATS ?? "");
  const elapsed = previous ? (sample.at - previous.at) / 1000 : 0;
  const devices = blocks.map((b) => {
    const name = String(b.name);
    const d = emptyDisk(name);
    d.model = str(b.model);
    d.bus = str(b.tran);
    d.capacityBytes = numeric(b.size);
    d.media = media(b.rota);
    const now = counters[name];
    if (now) sample.disks[name] = now;
    const delta =
      now && !reboot ? difference(now, previous?.disks[name]) : null;
    if (delta && elapsed > 0) {
      d.readBps = (delta[1] * 512) / elapsed;
      d.writeBps = (delta[4] * 512) / elapsed;
      d.activePercent = Math.min(100, delta[6] / (elapsed * 10));
      const ops = delta[0] + delta[3];
      d.latencyMs = ops > 0 ? (delta[2] + delta[5]) / ops : null;
    }
    return d;
  });
  return { devices };
}

function addresses(info: unknown, family: string): string[] {
  return arr(info)
    .filter((v) => v.family === family)
    .map((v) => v.local as string);
}

/** `ip -j addr`: the addresses of each interface. */
function addressAdapters(text: string): Record<string, AdapterDetails> {
  const adapters: Record<string, AdapterDetails> = {};
  for (const a of arr(json(text))) {
    if (!str(a.ifname)) continue;
    const d = emptyAdapter();
    d.ipv4 = addresses(a.addr_info, "inet");
    d.ipv6 = addresses(a.addr_info, "inet6");
    d.mac = str(a.address);
    d.type = str(a.link_type);
    adapters[String(a.ifname)] = d;
  }
  return adapters;
}

/** BusyBox `ip` has no `-j`: "name address/prefix" lines instead. */
function addPlainAddresses(
  adapters: Record<string, AdapterDetails>,
  text: string,
): void {
  for (const line of text.split("\n")) {
    const [name, address] = line.trim().split(/\s+/);
    if (!address) continue;
    const d = (adapters[name] ??= emptyAdapter());
    const family = address.includes(":") ? "ipv6" : "ipv4";
    (d[family] ??= []).push(address.split("/")[0]);
  }
}

/** /sys/class/net: speed, duplex, type, MAC and driver. */
function addLinks(
  adapters: Record<string, AdapterDetails>,
  text: string,
): void {
  for (const line of text.split("\n")) {
    const [name, speed, duplex, type, mac, driver] = line.split("|");
    if (!name) continue;
    const d = adapters[name] ?? emptyAdapter();
    d.linkMbps = numeric(speed);
    d.duplex = str(duplex);
    d.mac = str(mac);
    d.model =
      driver && driver !== name && driver !== "driver" ? str(driver) : null;
    d.type =
      type === "1" ? "Ethernet" : type === "772" ? "loopback" : str(type);
    adapters[name] = d;
  }
}

/** `resolvectl dns`. */
function addDns(adapters: Record<string, AdapterDetails>, text: string): void {
  for (const line of text.split("\n")) {
    const match = line.match(/^Link \d+ \(([^)]+)\):\s*(.*)/);
    if (match && adapters[match[1]])
      adapters[match[1]].dns = match[2].trim()
        ? match[2].trim().split(/\s+/)
        : [];
  }
}

function readAdapters({ sections: s }: LinuxInput): PerformanceResult {
  const adapters = addressAdapters(s.ADDR);
  if (!Object.keys(adapters).length) addPlainAddresses(adapters, s.ADDRS ?? "");
  addLinks(adapters, s.LINKS ?? "");
  addDns(adapters, s.DNS ?? "");
  return { adapters };
}

const SECTIONS: Array<
  [names: string[], read: (input: LinuxInput) => PerformanceResult]
> = [
  [["CPU"], readCpu],
  [["MEM"], readMemory],
  [["BLOCK"], readDisks],
  [["ADDR", "LINKS"], readAdapters],
];

/** Reads the details in the sections of a Linux sample. */
export function parseLinuxPerformance(
  sections: Record<string, string>,
  previous: PerformanceSample | undefined,
  sample: PerformanceSample,
): PerformanceResult {
  sample.uptime = numeric(sections.UPTIME?.split(/\s+/)[0]);
  const reboot =
    previous?.uptime != null &&
    sample.uptime != null &&
    sample.uptime < previous.uptime;
  const input = { sections, previous, sample, reboot };
  return Object.assign(
    {},
    ...SECTIONS.filter(([names]) => names.some((name) => name in sections)).map(
      ([, read]) => read(input),
    ),
  );
}
