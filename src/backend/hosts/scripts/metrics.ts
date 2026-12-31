/**
 * Linux metrics: one awk sample of /proc for CPU, memory, load, network and
 * processes, plus df parsing for disks.
 */

// One awk reads every /proc file itself, so a sample is one exec of awk instead
// of a shell plus six tools. Output sections are split by @@; each process line
// is pid, utime+stime ticks, rss pages, starttime, state, ppid, comm.
const AWK = String.raw`BEGIN{f="/proc/stat";while((getline l<f)>0)if(l~/^cpu/)print l;close(f);print "@@";f="/proc/meminfo";while((getline l<f)>0)if(l~/^(MemTotal|MemFree|MemAvailable|Buffers|Cached|SwapTotal|SwapFree):/)print l;close(f);print "@@";f="/proc/loadavg";getline l<f;print l;close(f);f="/proc/uptime";getline l<f;print l;close(f);print "@@";f="/proc/net/dev";while((getline l<f)>0)print l;close(f);print "@@";print pg;print "@@";for(i=1;i<ARGC;i++){f=ARGV[i];if((getline s<f)>0){a=index(s,"(");if(a&&match(s,/\)[^)]*$/)){split(substr(s,RSTART+2),x," ");print substr(s,1,a-2)"	"(x[12]+x[13])"	"x[22]"\t"x[20]"\t"x[1]"	"x[2]"	"substr(s,a+1,RSTART-a-1)}}close(f)}}`;

/** The live sample command. The page size never changes on a host, so pass it back once known. */
export const liveCmd = (pageBytes?: number) =>
  "awk -v pg=" +
  (pageBytes ?? '"$(getconf PAGESIZE)"') +
  " '" +
  AWK +
  "' /proc/[0-9]*/stat";

export interface LiveSample {
  /** The admin minimum between samples; the client never polls faster. */
  minIntervalS?: number;
  cpu: number | null;
  cpuMix?: { user: number; system: number; iowait: number; steal: number };
  cores: Array<number | null>;
  coreIds: string[];
  memTotalKb: number;
  memCachedKb: number;
  memFreeKb: number;
  memUsedKb: number;
  swapTotalKb: number;
  swapUsedKb: number;
  load: [number, number, number];
  net: Array<{ name: string; rxBps: number | null; txBps: number | null }>;
  count: number;
  running: number;
  procs: Array<{
    pid: number;
    name: string;
    cpu: number;
    memKb: number;
    state: string;
    ppid: number;
  }>;
  /** Seconds since boot. */
  uptime?: number;
  /** Total bytes received and sent on every interface but lo, since boot. */
  netTotals?: { rx: number; tx: number };
}

/** What the next call needs from this one. */
export interface LivePrev {
  at: number;
  uptime: number;
  pageBytes: number;
  cpu: Map<string, { total: number; idle: number }>;
  /** Aggregate user nice system idle iowait irq softirq steal ticks, for the breakdown. */
  cpuRaw?: number[];
  /** Keyed by pid:starttime so a reused pid never inherits another process's ticks. */
  ticks: Map<string, number>;
  net: Map<string, { rx: number; tx: number }>;
}

/**
 * Total and idle ticks from a /proc/stat `cpu` line. Only the first 8 fields
 * count: guest and guest_nice are already inside user and nice.
 */
export function parseCpuLine(
  cpuLine: string,
): { total: number; idle: number } | undefined {
  const parts = cpuLine.trim().split(/\s+/);
  if (parts[0] !== "cpu") return undefined;
  const nums = parts
    .slice(1, 9)
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n));
  if (nums.length < 4) return undefined;
  const idle = (nums[3] ?? 0) + (nums[4] ?? 0);
  const total = nums.reduce((a, b) => a + b, 0);
  return { total, idle };
}

const TOP_N = 60;

/** The `cpu` lines of /proc/stat, total and per core. */
function readCpuTicks(section: string) {
  // Only the first 8 fields: guest and guest_nice are already inside user and nice.
  const cpu = new Map<string, { total: number; idle: number }>();
  let cpuRaw: number[] | undefined;
  for (const l of section.split("\n")) {
    const name = l.split(/\s+/)[0];
    if (!name.startsWith("cpu")) continue;
    if (name === "cpu") cpuRaw = l.split(/\s+/).slice(1, 9).map(Number);
    const c = parseCpuLine(
      l
        .replace(/^cpu\d*/, "cpu")
        .split(/\s+/)
        .slice(0, 9)
        .join(" "),
    );
    if (c) cpu.set(name, c);
  }
  return { cpu, cpuRaw };
}

/** Matched by name, so an offline core does not shift the ones after it. */
function busyPercent(
  name: string,
  cpu: LivePrev["cpu"],
  prev: LivePrev | undefined,
): number | null {
  const p = prev?.cpu.get(name);
  const c = cpu.get(name);
  if (!p || !c || c.total <= p.total) return null;
  const used = c.total - p.total - (c.idle - p.idle);
  return Math.max(0, Math.min(100, (used / (c.total - p.total)) * 100));
}

/** Where the busy time went since the last sample, as percent of all ticks. */
function cpuMixOf(
  cpuRaw: number[] | undefined,
  before: number[] | undefined,
): LiveSample["cpuMix"] {
  if (!before || !cpuRaw || cpuRaw.length !== 8) return undefined;
  const d = cpuRaw.map((v, i) => v - (before[i] ?? 0));
  const total = d.reduce((a, b) => a + b, 0);
  if (total <= 0 || !d.every((v) => v >= 0)) return undefined;
  const p = (n: number) => (n / total) * 100;
  return {
    user: p(d[0] + d[1]),
    system: p(d[2] + d[5] + d[6]),
    iowait: p(d[4]),
    steal: p(d[7]),
  };
}

function readMeminfo(section: string): Record<string, number> {
  const mem: Record<string, number> = {};
  for (const l of section.split("\n")) {
    const m = l.match(/^(\w+):\s+(\d+)/);
    if (m) mem[m[1]] = Number(m[2]);
  }
  return mem;
}

function readNetTotals(section: string): LivePrev["net"] {
  const nets = new Map<string, { rx: number; tx: number }>();
  for (const l of section.split("\n")) {
    const [name, rest] = l.split(":");
    if (!rest || name.trim() === "lo") continue;
    const f = rest.trim().split(/\s+/);
    nets.set(name.trim(), { rx: Number(f[0]) || 0, tx: Number(f[8]) || 0 });
  }
  return nets;
}

/** Each interface's bytes per second, and the totals since boot. */
function netRates(
  nets: LivePrev["net"],
  prev: LivePrev | undefined,
  uptime: number,
) {
  // A reboot makes uptime go backwards, so rates start again.
  const dt = prev && uptime > prev.uptime ? uptime - prev.uptime : 0;
  const rate = (now: number, before: number | undefined) =>
    dt > 0 && before !== undefined && now >= before
      ? (now - before) / dt
      : null;
  const netTotals = { rx: 0, tx: 0 };
  for (const c of nets.values()) {
    netTotals.rx += c.rx;
    netTotals.tx += c.tx;
  }
  return {
    netTotals,
    net: [...nets].map(([name, c]) => ({
      name,
      rxBps: rate(c.rx, prev?.net.get(name)?.rx),
      txBps: rate(c.tx, prev?.net.get(name)?.tx),
    })),
  };
}

/** /proc/loadavg, then /proc/uptime. */
function readLoad(section: string) {
  const [la = "", up = ""] = section.trim().split("\n");
  const parts = la.split(/\s+/).map(Number);
  const load: [number, number, number] = [
    parts[0] || 0,
    parts[1] || 0,
    parts[2] || 0,
  ];
  return { load, uptime: Number(up.split(/\s+/)[0]) || 0 };
}

/**
 * What programs could still get, in KiB. Kernels before 3.14 do not say, so it
 * is added up the way free did back then.
 */
export function availableKb(
  value: (key: string) => number | null | undefined,
): number | null {
  const known = value("MemAvailable");
  if (known != null) return known;
  const free = value("MemFree");
  if (free == null) return null;
  return free + (value("Buffers") ?? 0) + (value("Cached") ?? 0);
}

function memoryFields(mem: Record<string, number>) {
  const memTotalKb = mem.MemTotal;
  const swapTotalKb = mem.SwapTotal ?? 0;
  return {
    memTotalKb,
    memCachedKb: (mem.Buffers ?? 0) + (mem.Cached ?? 0),
    memFreeKb: mem.MemFree ?? 0,
    memUsedKb: memTotalKb - (availableKb((key) => mem[key]) ?? 0),
    swapTotalKb,
    swapUsedKb: swapTotalKb - (mem.SwapFree ?? 0),
  };
}

/** The process rows, busiest first. CPU is a share of one core, like top. */
function readProcessTicks(
  section: string,
  prev: LivePrev | undefined,
  { allTicks, cores, pageKb }: Record<"allTicks" | "cores" | "pageKb", number>,
) {
  const ticks = new Map<string, number>();
  const procs: LiveSample["procs"] = [];
  for (const l of section.split("\n")) {
    const [pid, t, rss, start, state, ppid, ...rest] = l.split("\t");
    const name = rest.join("\t");
    if (!name) continue;
    const key = pid + ":" + start;
    const tk = Number(t) || 0;
    ticks.set(key, tk);
    const before = prev?.ticks.get(key);
    procs.push({
      pid: Number(pid),
      name,
      cpu:
        before !== undefined && allTicks > 0 && tk >= before
          ? ((tk - before) / allTicks) * cores * 100
          : 0,
      memKb: (Number(rss) || 0) * pageKb,
      state: state || "?",
      ppid: Number(ppid) || 0,
    });
  }
  procs.sort((a, b) => b.cpu - a.cpu || b.memKb - a.memKb);
  return { ticks, procs };
}

/** Parses `liveCmd()` output. Rates need the `next` of the previous call. */
export function parseLive(
  output: string,
  prev: LivePrev | undefined,
  at = Date.now(),
): { sample: LiveSample; next: LivePrev } {
  const [cpuS = "", memS = "", loadS = "", netS = "", pageS = "", procS = ""] =
    output.split("@@\n");

  const { cpu, cpuRaw } = readCpuTicks(cpuS);
  const mem = readMeminfo(memS);
  const { load, uptime } = readLoad(loadS);
  const nets = readNetTotals(netS);
  const pageBytes = Number(pageS.trim()) || prev?.pageBytes || 4096;
  const cores = [...cpu.keys()].filter((k) => k !== "cpu");
  const allTicks =
    (cpu.get("cpu")?.total ?? 0) - (prev?.cpu.get("cpu")?.total ?? Infinity);
  const { ticks, procs } = readProcessTicks(procS, prev, {
    allTicks,
    cores: Math.max(1, cores.length),
    pageKb: pageBytes / 1024,
  });

  // Awk exits 0 when /proc is missing (macOS, restricted containers); that is not a sample.
  if (!cpu.has("cpu") || !mem.MemTotal || !uptime) {
    throw new Error("live sample unavailable: /proc data missing");
  }
  const pct = (name: string) => busyPercent(name, cpu, prev);
  return {
    sample: {
      cpu: pct("cpu"),
      cores: cores.map(pct),
      coreIds: cores.map((k) => k.slice(3)),
      cpuMix: cpuMixOf(cpuRaw, prev?.cpuRaw),
      ...memoryFields(mem),
      load,
      ...netRates(nets, prev, uptime),
      count: procs.length,
      running: procs.filter((p) => p.state === "R").length,
      procs: procs.slice(0, TOP_N),
      uptime,
    },
    next: { at, uptime, pageBytes, cpu, cpuRaw, ticks, net: nets },
  };
}

// Disks

const DARWIN_DATA_MOUNT = "/System/Volumes/Data";
const PSEUDO_FS_RE =
  /^(tmpfs|devtmpfs|overlay|udev|none|shm|squashfs|efivarfs)$/;

// In a container the root itself is an overlay, and it is the disk that fills.
const isShownFs = (type: string, mount: string) =>
  !PSEUDO_FS_RE.test(type) || (type === "overlay" && mount === "/");

interface DfRow {
  filesystem: string;
  type: string;
  mount: string;
  parts: string[];
}

export interface DiskFilesystem {
  filesystem: string;
  type: string;
  mount: string;
  percent: number | null;
  usedHuman: string | null;
  totalHuman: string | null;
  availableHuman: string | null;
  usedBytes: number | null;
  totalBytes: number | null;
  availableBytes: number | null;
  /** Left out for filesystems without a fixed number of inodes. */
  inodesTotal?: number;
  inodesUsed?: number;
  inodesPercent?: number | null;
  label?: string;
}

export interface MonitoredMount {
  path: string;
  label?: string;
}

/**
 * Parses `df -T -P` style output: Filesystem, Type, then the size columns,
 * with Mounted-on last. Pseudo filesystems are left out.
 */
export function parseDfLines(output: string): DfRow[] {
  return output
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/\s+/);
      return {
        filesystem: parts[0] || "",
        type: parts[1] || "",
        mount: parts.slice(6).join(" "),
        parts,
      };
    })
    .filter((row) => row.parts.length >= 7 && isShownFs(row.type, row.mount));
}

/** A size like `df -h` prints it: always rounded up, "9.4G" or "120M". */
function dfHuman(bytes: number): string {
  const units = ["", "K", "M", "G", "T", "P", "E"];
  let value = bytes;
  let unit = 0;
  for (; value >= 1024 && unit < units.length - 1; unit++) value /= 1024;
  let rounded = value < 10 ? Math.ceil(value * 10) / 10 : Math.ceil(value);
  if (rounded >= 1024 && unit < units.length - 1) {
    rounded = 1;
    unit++;
  }
  const text = unit > 0 && rounded < 10 ? rounded.toFixed(1) : String(rounded);
  return `${text}${units[unit]}`;
}

/** A share like the percent column of `df`: of what can be used, rounded up. */
function dfPercent(used: number, usable: number): number {
  return Math.max(0, Math.min(100, Math.ceil((used * 100) / usable)));
}

/** Adds the inode counts of a `df -iP` to the filesystems it lists. */
export function withInodes(
  filesystems: DiskFilesystem[],
  output: string,
): DiskFilesystem[] {
  const counts = new Map<string, { total: number; used: number }>();
  for (const line of output.split("\n")) {
    const parts = line.trim().split(/\s+/);
    const total = Number(parts[1]);
    const used = Number(parts[2]);
    if (parts.length < 6 || !(total > 0) || !(used >= 0)) continue;
    counts.set(parts.slice(5).join(" "), { total, used });
  }
  return filesystems.map((fs) => {
    const count = counts.get(fs.mount);
    if (!count) return fs;
    return {
      ...fs,
      inodesTotal: count.total,
      inodesUsed: count.used,
      inodesPercent: dfPercent(count.used, count.total),
    };
  });
}

/** The most used real filesystem in a `df -TkP` row set. */
export function findWorstMountIndex(bytesRows: DfRow[]): {
  index: number;
  usedBytes: number;
  totalBytes: number;
} {
  let worstIndex = -1;
  let worstUsedBytes = -1;
  let worstTotalBytes = 0;
  bytesRows.forEach((row, index) => {
    const totalBytes = Number(row.parts[2]);
    const usedBytes = Number(row.parts[3]);
    if (
      !Number.isFinite(totalBytes) ||
      !Number.isFinite(usedBytes) ||
      totalBytes <= 0
    ) {
      return;
    }
    const usedRatio = usedBytes / totalBytes;
    const worstRatio =
      worstTotalBytes > 0 ? worstUsedBytes / worstTotalBytes : -1;
    if (usedRatio > worstRatio) {
      worstIndex = index;
      worstUsedBytes = usedBytes;
      worstTotalBytes = totalBytes;
    }
  });
  return {
    index: worstIndex,
    usedBytes: worstUsedBytes,
    totalBytes: worstTotalBytes,
  };
}

/**
 * Merges `df -TkP` size rows (parts[2..4] in `blockSizeBytes` units) and
 * `df -hT -P` human rows into one list. Human rows only supply the display
 * text, matched by mount point so a mismatched row count can't shift them.
 * Without human rows the text is worked out from the sizes.
 */
export function buildFilesystemList(
  bytesRows: DfRow[],
  humanRows: DfRow[] | null,
  blockSizeBytes = 1,
): DiskFilesystem[] {
  const aligned = humanRows?.length === bytesRows.length;
  const human = (bytes: number, text: string | undefined) =>
    humanRows ? text || null : Number.isFinite(bytes) ? dfHuman(bytes) : null;
  return bytesRows
    .map((row, index): DiskFilesystem | null => {
      const totalBytes = Number(row.parts[2]) * blockSizeBytes;
      const usedBytes = Number(row.parts[3]) * blockSizeBytes;
      const availableBytes = Number(row.parts[4]) * blockSizeBytes;
      if (!Number.isFinite(totalBytes) || totalBytes <= 0) return null;
      const humanRow = aligned
        ? humanRows?.[index]
        : humanRows?.find((h) => h.mount === row.mount);
      const percent = Number.isFinite(usedBytes)
        ? dfPercent(
            usedBytes,
            // Without the blocks reserved for root, which nobody else gets.
            usedBytes + availableBytes || totalBytes,
          )
        : null;
      return {
        filesystem: row.filesystem,
        type: row.type,
        mount: row.mount,
        percent,
        usedHuman: human(usedBytes, humanRow?.parts[3]),
        totalHuman: human(totalBytes, humanRow?.parts[2]),
        availableHuman: human(availableBytes, humanRow?.parts[4]),
        usedBytes: Number.isFinite(usedBytes) ? usedBytes : null,
        totalBytes,
        availableBytes: Number.isFinite(availableBytes) ? availableBytes : null,
      };
    })
    .filter((fs): fs is DiskFilesystem => fs !== null);
}

/**
 * The headline disk is the root filesystem. On macOS "/" is the small sealed
 * system volume, so the data volume wins there. With no root mount the most
 * used one is shown.
 */
export function selectPrimaryFilesystem(
  filesystems: DiskFilesystem[],
): DiskFilesystem | null {
  if (filesystems.length === 0) return null;
  const root =
    filesystems.find((fs) => fs.mount === DARWIN_DATA_MOUNT) ??
    filesystems.find((fs) => fs.mount === "/");
  if (root) return root;
  let best = filesystems[0];
  for (const fs of filesystems) {
    const ratio = (fs.usedBytes ?? 0) / (fs.totalBytes || 1);
    const bestRatio = (best.usedBytes ?? 0) / (best.totalBytes || 1);
    if (ratio > bestRatio) best = fs;
  }
  return best;
}

/**
 * Drops mounts by exact path ("/mnt/nas") or by filesystem type substring
 * ("nfs" matches nfs and nfs4), so network shares can be hidden.
 */
export function filterExcludedFilesystems(
  filesystems: DiskFilesystem[],
  excludedMounts?: string[] | null,
): DiskFilesystem[] {
  if (!excludedMounts || excludedMounts.length === 0) return filesystems;
  const normalized = excludedMounts
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  if (normalized.length === 0) return filesystems;
  return filesystems.filter((fs) => {
    const mount = fs.mount.toLowerCase();
    const type = fs.type.toLowerCase();
    return !normalized.some(
      (entry) => mount === entry || (type && type.includes(entry)),
    );
  });
}

export function mergeMonitoredFilesystems(
  filesystems: DiskFilesystem[],
  monitored: MonitoredMount[],
  customFilesystems: Array<DiskFilesystem | null>,
): DiskFilesystem[] {
  const result = [...filesystems];
  monitored.forEach((entry, index) => {
    const path = entry.path.trim();
    const custom = customFilesystems[index];
    if (!path || !custom) return;
    const existing = result.find((fs) => fs.mount === path);
    if (existing) {
      existing.label = entry.label?.trim() || undefined;
      return;
    }
    result.push({
      ...custom,
      mount: path,
      label: entry.label?.trim() || undefined,
    });
  });
  return result;
}
