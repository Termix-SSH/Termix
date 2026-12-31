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

type CpuTicks = Map<string, { total: number; idle: number }>;
type NetBytes = LivePrev["net"];

function readCpu(section: string): { cpu: CpuTicks; raw?: number[] } {
  const cpu: CpuTicks = new Map();
  let raw: number[] | undefined;
  for (const line of section.split("\n")) {
    // Only the first 8 fields: guest and guest_nice are already inside user and nice.
    const [name, ...fields] = line.split(/\s+/).slice(0, 9);
    if (!name.startsWith("cpu")) continue;
    if (name === "cpu") raw = fields.map(Number);
    const ticks = parseCpuLine(["cpu", ...fields].join(" "));
    if (ticks) cpu.set(name, ticks);
  }
  return { cpu, raw };
}

/** Where the busy time went since the last sample, as percent of all ticks. */
function cpuMix(
  now: number[] | undefined,
  before: number[] | undefined,
): LiveSample["cpuMix"] {
  if (!now || !before || now.length !== 8) return undefined;
  const spent = now.map((ticks, i) => ticks - (before[i] ?? 0));
  const total = spent.reduce((a, b) => a + b, 0);
  if (!(total > 0) || !spent.every((ticks) => ticks >= 0)) return undefined;
  const percent = (ticks: number) => (ticks / total) * 100;
  return {
    user: percent(spent[0] + spent[1]),
    system: percent(spent[2] + spent[5] + spent[6]),
    iowait: percent(spent[4]),
    steal: percent(spent[7]),
  };
}

function readMemory(section: string): Record<string, number> {
  const mem: Record<string, number> = {};
  for (const line of section.split("\n")) {
    const m = line.match(/^(\w+):\s+(\d+)/);
    if (m) mem[m[1]] = Number(m[2]);
  }
  return mem;
}

function memoryOf(mem: Record<string, number>) {
  const memTotalKb = mem.MemTotal;
  const swapTotalKb = mem.SwapTotal ?? 0;
  return {
    memTotalKb,
    memCachedKb: (mem.Buffers ?? 0) + (mem.Cached ?? 0),
    memFreeKb: mem.MemFree ?? 0,
    memUsedKb: memTotalKb - (mem.MemAvailable ?? 0),
    swapTotalKb,
    swapUsedKb: swapTotalKb - (mem.SwapFree ?? 0),
  };
}

function readNet(section: string): NetBytes {
  const net: NetBytes = new Map();
  for (const line of section.split("\n")) {
    const [name, rest] = line.split(":");
    if (!rest || name.trim() === "lo") continue;
    const f = rest.trim().split(/\s+/);
    net.set(name.trim(), { rx: Number(f[0]) || 0, tx: Number(f[8]) || 0 });
  }
  return net;
}

function netOf(
  net: NetBytes,
  uptime: number,
  prev: LivePrev | undefined,
): Pick<LiveSample, "net" | "netTotals"> {
  // A reboot makes uptime go backwards, so rates start again.
  const seconds = prev && uptime > prev.uptime ? uptime - prev.uptime : 0;
  const rate = (now: number, before: number | undefined) =>
    seconds > 0 && before !== undefined && now >= before
      ? (now - before) / seconds
      : null;
  const all = [...net];
  return {
    net: all.map(([name, bytes]) => ({
      name,
      rxBps: rate(bytes.rx, prev?.net.get(name)?.rx),
      txBps: rate(bytes.tx, prev?.net.get(name)?.tx),
    })),
    netTotals: {
      rx: all.reduce((sum, [, bytes]) => sum + bytes.rx, 0),
      tx: all.reduce((sum, [, bytes]) => sum + bytes.tx, 0),
    },
  };
}

/** Every process, busiest first. `percentPerTick` is 0 without an earlier sample. */
function readProcs(
  section: string,
  pageKb: number,
  percentPerTick: number,
  before: LivePrev["ticks"] | undefined,
): { procs: LiveSample["procs"]; ticks: LivePrev["ticks"] } {
  const ticks: LivePrev["ticks"] = new Map();
  const procs: LiveSample["procs"] = [];
  for (const line of section.split("\n")) {
    const [pid, t, rss, start, state, ppid, ...rest] = line.split("\t");
    const name = rest.join("\t");
    if (!name) continue;
    const key = pid + ":" + start;
    const now = Number(t) || 0;
    ticks.set(key, now);
    const last = before?.get(key);
    procs.push({
      pid: Number(pid),
      name,
      cpu:
        last !== undefined && now >= last ? (now - last) * percentPerTick : 0,
      memKb: (Number(rss) || 0) * pageKb,
      state: state || "?",
      ppid: Number(ppid) || 0,
    });
  }
  procs.sort((a, b) => b.cpu - a.cpu || b.memKb - a.memKb);
  return { procs, ticks };
}

/** Parses `liveCmd()` output. Rates need the `next` of the previous call. */
export function parseLive(
  output: string,
  prev: LivePrev | undefined,
  at = Date.now(),
): { sample: LiveSample; next: LivePrev } {
  const [cpuS = "", memS = "", loadS = "", netS = "", pageS = "", procS = ""] =
    output.split("@@\n");

  const { cpu, raw: cpuRaw } = readCpu(cpuS);
  const all = cpu.get("cpu");
  const mem = readMemory(memS);
  const [la = "", up = ""] = loadS.trim().split("\n");
  const load = la.split(/\s+/).map(Number);
  const uptime = Number(up.split(/\s+/)[0]) || 0;
  // Awk exits 0 when /proc is missing (macOS, restricted containers); that is not a sample.
  if (!all || !mem.MemTotal || !uptime) {
    throw new Error("live sample unavailable: /proc data missing");
  }

  // Matched by name, so an offline core does not shift the ones after it.
  const pct = (name: string) => {
    const p = prev?.cpu.get(name);
    const c = cpu.get(name);
    if (!p || !c || c.total <= p.total) return null;
    const used = c.total - p.total - (c.idle - p.idle);
    return Math.max(0, Math.min(100, (used / (c.total - p.total)) * 100));
  };
  const cores = [...cpu.keys()].filter((name) => name !== "cpu");

  const pageBytes = Number(pageS.trim()) || prev?.pageBytes || 4096;
  const allBefore = prev?.cpu.get("cpu");
  const spent = allBefore ? all.total - allBefore.total : 0;
  const { procs, ticks } = readProcs(
    procS,
    pageBytes / 1024,
    spent > 0 ? (Math.max(1, cores.length) * 100) / spent : 0,
    prev?.ticks,
  );
  const net = readNet(netS);
  return {
    sample: {
      cpu: pct("cpu"),
      cores: cores.map(pct),
      coreIds: cores.map((name) => name.slice(3)),
      cpuMix: cpuMix(cpuRaw, prev?.cpuRaw),
      ...memoryOf(mem),
      load: [load[0] || 0, load[1] || 0, load[2] || 0],
      ...netOf(net, uptime, prev),
      count: procs.length,
      running: procs.filter((p) => p.state === "R").length,
      procs: procs.slice(0, TOP_N),
      uptime,
    },
    next: { at, uptime, pageBytes, cpu, cpuRaw, ticks, net },
  };
}

// Disks

const DARWIN_DATA_MOUNT = "/System/Volumes/Data";
const PSEUDO_FS_RE =
  /^(tmpfs|devtmpfs|overlay|udev|none|shm|squashfs|efivarfs)$/;

/** GNU df sizes in KiB, without the header. */
export const DF_BYTES_COMMAND = "df -TkP | tail -n +2";
/** GNU df sizes as short human text, without the header. */
export const DF_HUMAN_COMMAND = "df -hT -P | tail -n +2";

export interface DfRow {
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
  label?: string;
}

export interface MonitoredMount {
  path: string;
  label?: string;
}

function toFixedNum(n: number | null | undefined, digits = 2): number | null {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  return Number(n.toFixed(digits));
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
    .filter((row) => row.parts.length >= 7 && !PSEUDO_FS_RE.test(row.type));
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
 */
export function buildFilesystemList(
  bytesRows: DfRow[],
  humanRows: DfRow[],
  blockSizeBytes = 1,
): DiskFilesystem[] {
  const aligned = humanRows.length === bytesRows.length;
  return bytesRows
    .map((row, index): DiskFilesystem | null => {
      const totalBytes = Number(row.parts[2]) * blockSizeBytes;
      const usedBytes = Number(row.parts[3]) * blockSizeBytes;
      const availableBytes = Number(row.parts[4]) * blockSizeBytes;
      if (!Number.isFinite(totalBytes) || totalBytes <= 0) return null;
      const humanRow = aligned
        ? humanRows[index]
        : humanRows.find((h) => h.mount === row.mount);
      const percent = Number.isFinite(usedBytes)
        ? Math.max(0, Math.min(100, (usedBytes / totalBytes) * 100))
        : null;
      return {
        filesystem: row.filesystem,
        type: row.type,
        mount: row.mount,
        percent: toFixedNum(percent, 0),
        usedHuman: humanRow?.parts[3] || null,
        totalHuman: humanRow?.parts[2] || null,
        availableHuman: humanRow?.parts[4] || null,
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

/** Host name, OS, kernel and arch in one exec, as key=value lines. */
export const SYSTEM_INFO_COMMAND = `echo "hostname=$(hostname 2>/dev/null || cat /etc/hostname 2>/dev/null)"; echo "os=$( . /etc/os-release 2>/dev/null; echo "$PRETTY_NAME")"; echo "kernel=$(uname -r 2>/dev/null)"; echo "arch=$(uname -m 2>/dev/null)"`;
