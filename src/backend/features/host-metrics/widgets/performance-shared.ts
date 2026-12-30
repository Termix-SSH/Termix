import type {
  CpuDetails,
  MemoryDetails,
  PhysicalDisk,
  AdapterDetails,
} from "../../../../types/host-metrics/metrics.js";

export type PerformanceGroup = "cpu" | "memory" | "disk" | "network";
type HardwareCache = Record<string, { at: number; rows: unknown[] }>;
export interface PerformanceSample {
  at: number;
  uptime: number | null;
  cpu: Record<string, number[]>;
  disks: Record<string, number[]>;
  hardware?: HardwareCache;
}
export type PerformanceSamples = Map<number, PerformanceSample>;
export interface PerformanceResult {
  cpu?: CpuDetails;
  perCore?: Array<number | null>;
  coreIds?: string[];
  memory?: MemoryDetails;
  devices?: PhysicalDisk[];
  adapters?: Record<string, AdapterDetails>;
  adapterStates?: Record<string, string>;
}

export function numeric(v: unknown): number | null {
  if (
    (typeof v !== "number" && typeof v !== "string") ||
    (typeof v === "string" && !v.trim())
  )
    return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
export function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}
/** One object of what a host's script printed; nothing in it is trusted. */
export type Raw = Record<string, unknown>;
export function json(s: string): Raw | null {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
export function obj(v: unknown): Raw {
  return v && typeof v === "object" ? (v as Raw) : {};
}
export function arr(v: unknown): Raw[] {
  return (Array.isArray(v) ? v : v != null ? [v] : []).map(obj);
}
export function scale(v: unknown, factor: number): number | null {
  const n = numeric(v);
  return n == null ? null : n * factor;
}
export function emptyCpu(semantics: CpuDetails["semantics"]): CpuDetails {
  return {
    model: null,
    currentGHz: null,
    baseGHz: null,
    maxGHz: null,
    sockets: null,
    physicalCores: null,
    logicalCores: null,
    virtualization: null,
    l1Bytes: null,
    l2Bytes: null,
    l3Bytes: null,
    processes: null,
    threads: null,
    handles: null,
    uptimeSeconds: null,
    semantics,
  };
}
export function emptyMemory(
  semantics: MemoryDetails["semantics"],
): MemoryDetails {
  return {
    availableBytes: null,
    compressedBytes: null,
    committedBytes: null,
    commitLimitBytes: null,
    cachedBytes: null,
    pagedPoolBytes: null,
    nonpagedPoolBytes: null,
    reclaimableSlabBytes: null,
    unreclaimableSlabBytes: null,
    wiredBytes: null,
    installedBytes: null,
    hardwareReservedBytes: null,
    speedMHz: null,
    slotsUsed: null,
    slotsTotal: null,
    memoryType: null,
    formFactor: null,
    semantics,
  };
}
export function emptyDisk(id: string): PhysicalDisk {
  return {
    id,
    model: null,
    media: null,
    bus: null,
    capacityBytes: null,
    formattedBytes: null,
    system: null,
    pagefile: null,
    activePercent: null,
    readBps: null,
    writeBps: null,
    latencyMs: null,
  };
}
export function emptyAdapter(): AdapterDetails {
  return {
    model: null,
    type: null,
    ipv4: null,
    ipv6: null,
    dns: null,
    linkMbps: null,
    mac: null,
    duplex: null,
  };
}
/** How much each counter grew, or null after a reset or a changed list. */
export function difference(
  current: number[],
  previous: number[] | undefined,
): number[] | null {
  if (
    !previous ||
    current.length !== previous.length ||
    current.some((n, i) => !Number.isFinite(n) || n < previous[i])
  )
    return null;
  return current.map((n, i) => n - previous[i]);
}
