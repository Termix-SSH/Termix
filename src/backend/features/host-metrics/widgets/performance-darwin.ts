import type { AdapterDetails } from "../../../../types/host-metrics/metrics.js";
import {
  arr,
  emptyAdapter,
  emptyCpu,
  emptyDisk,
  emptyMemory,
  json,
  numeric,
  scale,
  str,
  type PerformanceGroup,
  type PerformanceResult,
} from "./performance-shared.js";

export const DARWIN_PERFORMANCE_SCRIPTS: Record<PerformanceGroup, string> = {
  cpu: `printf '\\n@@SYSCTL\\n'; sysctl machdep.cpu.brand_string hw.cpufrequency hw.cpufrequency_max hw.packages hw.physicalcpu hw.logicalcpu hw.l1icachesize hw.l1dcachesize hw.l2cachesize hw.l3cachesize kern.boottime 2>/dev/null
printf '\\n@@COUNTS\\n'; top -l 1 -n 0 2>/dev/null | awk '/^Processes:/ {for (i=3;i<=NF;i++) if ($i ~ /^threads/) print $2, $(i-1)}'
printf '\\n@@NOW\\n'; date +%s`,
  memory: `printf '\\n@@VM\\n'; vm_stat 2>/dev/null
printf '\\n@@MEMSIZE\\n'; sysctl -n hw.memsize 2>/dev/null`,
  disk: `printf '\\n@@MACDISKS\\n'; diskutil list physical -plist 2>/dev/null | plutil -convert json -o - - 2>/dev/null
for disk in $(diskutil list physical 2>/dev/null | awk '/^\\/dev\\/disk[0-9]+ / {sub("/dev/","",$1);print $1}' | sed -n '1,32p'); do printf '\\n@@MACDISK:%s\\n' "$disk"; diskutil info -plist "$disk" 2>/dev/null | plutil -convert json -o - - 2>/dev/null; done`,
  network: `printf '\\n@@IFCONFIG\\n'; ifconfig -a 2>/dev/null`,
};

type Sections = Record<string, string>;

function readCpu(s: Sections): PerformanceResult {
  const vals: Record<string, string> = {};
  for (const line of s.SYSCTL.split("\n")) {
    const i = line.indexOf(":");
    if (i >= 0) vals[line.slice(0, i)] = line.slice(i + 1).trim();
  }
  const c = emptyCpu("darwin");
  c.model = str(vals["machdep.cpu.brand_string"]);
  c.currentGHz = scale(vals["hw.cpufrequency"], 1e-9);
  c.maxGHz = scale(vals["hw.cpufrequency_max"], 1e-9);
  c.sockets = numeric(vals["hw.packages"]);
  c.physicalCores = numeric(vals["hw.physicalcpu"]);
  c.logicalCores = numeric(vals["hw.logicalcpu"]);
  c.l2Bytes = numeric(vals["hw.l2cachesize"]);
  c.l3Bytes = numeric(vals["hw.l3cachesize"]);
  const l1i = numeric(vals["hw.l1icachesize"]),
    l1d = numeric(vals["hw.l1dcachesize"]);
  c.l1Bytes = l1i != null && l1d != null ? l1i + l1d : null;
  const boot = vals["kern.boottime"]?.match(/sec = (\d+)/);
  const now = numeric(s.NOW);
  c.uptimeSeconds =
    boot && now != null ? Math.max(0, now - Number(boot[1])) : null;
  const counts = s.COUNTS?.split(/\s+/);
  c.processes = numeric(counts?.[0]);
  c.threads = numeric(counts?.[1]);
  return { cpu: c };
}

function readMemory(s: Sections): PerformanceResult {
  const m = emptyMemory("darwin");
  const page = s.VM.match(/page size of (\d+) bytes/);
  const vals: Record<string, number> = {};
  for (const line of s.VM.split("\n")) {
    const p = line.match(/^([^:]+):\s*(\d+)\./);
    if (p && page) vals[p[1]] = Number(p[2]) * Number(page[1]);
  }
  m.compressedBytes = vals["Pages occupied by compressor"] ?? null;
  m.wiredBytes = vals["Pages wired down"] ?? null;
  m.cachedBytes = vals["File-backed pages"] ?? null;
  m.installedBytes = numeric(s.MEMSIZE);
  return { memory: m };
}

function readDisks(s: Sections): PerformanceResult {
  const devices = arr(json(s.MACDISKS)?.AllDisksAndPartitions).map((b) => {
    const d = emptyDisk(String(b.DeviceIdentifier));
    d.capacityBytes = numeric(b.Size);
    const info = json(s[`MACDISK:${d.id}`]);
    if (!info) return d;
    d.model = str(info.MediaName);
    d.bus = str(info.BusProtocol);
    if (typeof info.SolidState === "boolean")
      d.media = info.SolidState ? "SSD" : "HDD";
    return d;
  });
  return { devices };
}

/** One indented line of an `ifconfig -a` interface. */
function readAdapterLine(d: AdapterDetails, line: string): void {
  const v4 = line.match(/^\s+inet (\S+)/),
    v6 = line.match(/^\s+inet6 (\S+)/),
    mac = line.match(/^\s+ether (\S+)/),
    media = line.match(/^\s+media: (.+)/);
  if (v4) d.ipv4?.push(v4[1]);
  if (v6) d.ipv6?.push(v6[1]);
  if (mac) d.mac = mac[1];
  if (media) {
    d.type = media[1];
    const speed = media[1].match(/(?<!\d)(\d+)base/);
    d.linkMbps = speed ? Number(speed[1]) : null;
    d.duplex = media[1].includes("full-duplex") ? "full" : null;
  }
}

function readAdapters(s: Sections): PerformanceResult {
  const adapters: Record<string, AdapterDetails> = {};
  let d: AdapterDetails | undefined;
  for (const line of s.IFCONFIG.split("\n")) {
    const match = line.match(/^(\S+):/);
    if (match) {
      d = { ...emptyAdapter(), ipv4: [], ipv6: [] };
      adapters[match[1]] = d;
    }
    if (d) readAdapterLine(d, line);
  }
  return { adapters };
}

const SECTIONS: Record<string, (sections: Sections) => PerformanceResult> = {
  SYSCTL: readCpu,
  VM: readMemory,
  MACDISKS: readDisks,
  IFCONFIG: readAdapters,
};

/** Reads the details in the sections of a macOS or FreeBSD sample. */
export function parseDarwinPerformance(sections: Sections): PerformanceResult {
  return Object.assign(
    {},
    ...Object.entries(SECTIONS)
      .filter(([name]) => name in sections)
      .map(([, read]) => read(sections)),
  );
}
