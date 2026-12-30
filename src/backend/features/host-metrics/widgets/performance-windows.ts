import type {
  AdapterDetails,
  MemoryDetails,
  PhysicalDisk,
} from "../../../../types/host-metrics/metrics.js";
import {
  arr,
  difference,
  emptyAdapter,
  emptyCpu,
  emptyDisk,
  emptyMemory,
  json,
  numeric,
  obj,
  scale,
  str,
  type PerformanceResult,
  type PerformanceSample,
  type Raw,
} from "./performance-shared.js";

interface WindowsInput {
  raw: Raw;
  previous: PerformanceSample | undefined;
  sample: PerformanceSample;
}

/** Exact SSH PowerShell payload; buildPerformanceScript prefixes the admin widget gate. */
export const WINDOWS_PERFORMANCE_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
if ($null -eq $groups) { $groups = @('cpu','memory','disk','network') }
if ($null -eq $hardware) { $hardware = [PSCustomObject]@{} }
function Read-Cim($name) { @(Get-CimInstance -ClassName $name -ErrorAction SilentlyContinue) }
function Read-Hardware($name, $properties) {
 $cached = $hardware.PSObject.Properties[$name]
 if ($null -ne $cached) { return @($cached.Value) }
 try {
  $rows = @(switch ($name) {
   'PhysicalDisks' { Get-PhysicalDisk -ErrorAction Stop | Select-Object DeviceId,SerialNumber,@{Name='MediaType';Expression={[string]$_.MediaType}} }
   'Disks' { Get-Disk -ErrorAction Stop | Select-Object Number,IsSystem,@{Name='BusType';Expression={[string]$_.BusType}} }
   default { Get-CimInstance -ClassName $name -ErrorAction Stop }
  })
  $rows = @($rows | Select-Object -Property $properties)
  $hardware | Add-Member -NotePropertyName $name -NotePropertyValue $rows
  return $rows
 } catch { return @() }
}
$r = @{ hardware=$hardware }
if ($groups -contains 'cpu') {
 $p = Read-Hardware 'Win32_Processor' @('Name','MaxClockSpeed','NumberOfCores','NumberOfLogicalProcessors','VirtualizationFirmwareEnabled','L2CacheSize','L3CacheSize')
 if (@($p).Count -eq 0) { $p = @([PSCustomObject]@{ Name=[string](Get-ItemProperty 'HKLM:\HARDWARE\DESCRIPTION\System\CentralProcessor\0').ProcessorNameString }) }
 $lp = @(Read-Cim 'Win32_PerfFormattedData_Counters_ProcessorInformation' | Where-Object { $_.Name -match '^\d+,\d+$' } | Sort-Object Name)
 $l1 = @(Read-Hardware 'Win32_CacheMemory' @('Level','InstalledSize') | Where-Object { $_.Level -eq 3 })
 $r.cpu = @{ processors=@($p); currentMHz=($lp | Where-Object { $null -ne $_.ProcessorFrequency } | Measure-Object -Property ProcessorFrequency -Average).Average; logical=@($lp | Select-Object Name,PercentProcessorTime,ProcessorFrequency); l1=@($l1 | Select-Object InstalledSize) }
}
if ($groups -contains 'memory') {
 $m = Read-Cim 'Win32_PerfFormattedData_PerfOS_Memory' | Select-Object -First 1
 $os = Read-Hardware 'Win32_OperatingSystem' @('TotalVisibleMemorySize') | Select-Object -First 1
 $r.memory = @{ counters=$m | Select-Object AvailableBytes,CacheBytes,StandbyCacheCoreBytes,StandbyCacheNormalPriorityBytes,StandbyCacheReserveBytes,ModifiedPageListBytes,CommittedBytes,CommitLimit,PoolPagedBytes,PoolNonpagedBytes; modules=@(Read-Hardware 'Win32_PhysicalMemory' @('Capacity','ConfiguredClockSpeed','SMBIOSMemoryType','FormFactor')); arrays=@(Read-Hardware 'Win32_PhysicalMemoryArray' @('MemoryDevices')); visibleKb=$os.TotalVisibleMemorySize }
}
if ($groups -contains 'disk') {
 $perf = Read-Cim 'Win32_PerfFormattedData_PerfDisk_PhysicalDisk'
 $rawperf = Read-Cim 'Win32_PerfRawData_PerfDisk_PhysicalDisk'
 $physical = @(Read-Hardware 'PhysicalDisks' @('DeviceId','SerialNumber','MediaType'))
 $disks = @(Read-Hardware 'Disks' @('Number','BusType','IsSystem'))
 $pagefilesKnown = $false; $pagefiles = @()
 try { $pagefiles = @(Get-CimInstance Win32_PageFileUsage -ErrorAction Stop); $pagefilesKnown = $true } catch {}
 $r.disks = @(foreach ($d in (Read-Hardware 'Win32_DiskDrive' @('Index','Model','Size','SerialNumber'))) {
  $sd = $disks | Where-Object { $_.Number -eq $d.Index } | Select-Object -First 1
  $c = $perf | Where-Object { ($_.Name -split ' ')[0] -eq [string]$d.Index } | Select-Object -First 1
  $rawc = $rawperf | Where-Object { ($_.Name -split ' ')[0] -eq [string]$d.Index } | Select-Object -First 1
  $pd = $physical | Where-Object { [string]$_.DeviceId -eq [string]$d.Index -and ([string]$d.SerialNumber).Trim() -ne '' -and ([string]$_.SerialNumber).Trim() -eq ([string]$d.SerialNumber).Trim() } | Select-Object -First 1
  $part = @(); $partKnown = $false; $formatted = $null
  try { $part = @(Get-Partition -DiskNumber $d.Index -ErrorAction Stop); $partKnown = $true; $vol = @($part | Get-Volume -ErrorAction Stop); if ($vol.Count -gt 0 -and @($vol | Where-Object { $null -eq $_.Size }).Count -eq 0) { $formatted = ($vol | Measure-Object Size -Sum).Sum } } catch {}
  $pf = if ($partKnown -and $pagefilesKnown -and $part.Count -gt 0) { @($part | Where-Object { $letter = [string]$_.DriveLetter; $letter -and ($pagefiles | Where-Object { $_.Name.StartsWith($letter + ':', [System.StringComparison]::OrdinalIgnoreCase) }) }).Count -gt 0 } else { $null }
  @{ id=[string]$d.Index; model=$d.Model; media=if($null -ne $pd){[string]$pd.MediaType}else{$null}; bus=if($null -ne $sd){[string]$sd.BusType}else{$null}; capacityBytes=$d.Size; formattedBytes=$formatted; system=if($null -ne $sd.IsSystem){[bool]$sd.IsSystem}else{$null}; pagefile=$pf; idle=$c.PercentIdleTime; readBps=$c.DiskReadBytesPersec; writeBps=$c.DiskWriteBytesPersec; latencyTicks=$rawc.AvgDisksecPerTransfer; latencyOperations=$rawc.AvgDisksecPerTransfer_Base; frequency=$rawc.Frequency_PerfTime }
 })
}
if ($groups -contains 'network') {
 $r.network = @(foreach ($a in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
  if ($a.NetworkInterfaceType -eq 'Loopback' -or $a.NetworkInterfaceType -eq 'Tunnel') { continue }
  $p = $a.GetIPProperties()
  $mac = ($a.GetPhysicalAddress().GetAddressBytes() | ForEach-Object { $_.ToString('X2') }) -join '-'
  @{ name=$a.Name; state=[string]$a.OperationalStatus; model=$a.Description; type=[string]$a.NetworkInterfaceType; ipv4=@($p.UnicastAddresses | Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' } | ForEach-Object { [string]$_.Address }); ipv6=@($p.UnicastAddresses | Where-Object { $_.Address.AddressFamily -eq 'InterNetworkV6' } | ForEach-Object { [string]$_.Address }); dns=@($p.DnsAddresses | ForEach-Object { [string]$_ }); linkMbps=if($a.Speed -gt 0){$a.Speed / 1000000}else{$null}; mac=$mac; duplex=$null }
 })
}
ConvertTo-Json -InputObject $r -Depth 8 -Compress
`;

function sum(rows: Raw[], key: string): number | null {
  const nums = rows.map((r) => numeric(r?.[key]));
  return nums.length && nums.every((n) => n != null)
    ? nums.reduce<number>((s, n) => s + n!, 0)
    : null;
}

const MEMORY_TYPES: Record<number, string> = {
  20: "DDR",
  21: "DDR2",
  24: "DDR3",
  26: "DDR4",
  30: "LPDDR4",
  34: "DDR5",
  35: "LPDDR5",
};
const FORM_FACTORS: Record<number, string> = { 8: "DIMM", 12: "SODIMM" };

function virtualization(processors: Raw[]): string | null {
  const known =
    processors.length > 0 &&
    processors.every(
      (p) => typeof p.VirtualizationFirmwareEnabled === "boolean",
    );
  if (!known) return null;
  return processors.some((p) => p.VirtualizationFirmwareEnabled)
    ? "enabled"
    : "disabled";
}

function readCpu({ raw }: WindowsInput): PerformanceResult {
  if (!raw.cpu) return {};
  const cpu = obj(raw.cpu),
    c = emptyCpu("windows"),
    ps = arr(cpu.processors),
    p = ps[0],
    sys = obj(cpu.system);
  c.model = str(p?.Name);
  c.currentGHz = scale(
    "currentMHz" in cpu ? cpu.currentMHz : p?.CurrentClockSpeed,
    0.001,
  );
  c.maxGHz = scale(p?.MaxClockSpeed, 0.001);
  c.sockets = ps.length || null;
  c.physicalCores = sum(ps, "NumberOfCores");
  c.logicalCores = sum(ps, "NumberOfLogicalProcessors");
  c.virtualization = virtualization(ps);
  c.l1Bytes = scale(sum(arr(cpu.l1), "InstalledSize"), 1024);
  c.l2Bytes = scale(sum(ps, "L2CacheSize"), 1024);
  c.l3Bytes = scale(sum(ps, "L3CacheSize"), 1024);
  c.processes = numeric(sys.Processes);
  c.threads = numeric(sys.Threads);
  c.handles = numeric(cpu.handles);
  c.uptimeSeconds = numeric(sys.SystemUpTime);
  // Windows names them "group,number", which sorts as text: 0,10 before 0,2.
  const logical = arr(cpu.logical).sort((a, b) =>
    String(a.Name).localeCompare(String(b.Name), "en", { numeric: true }),
  );
  return {
    cpu: c,
    coreIds: logical.map((_, i) => String(i)),
    perCore: logical.map((p) => {
      const n = numeric(p.PercentProcessorTime);
      return n != null && n <= 100 ? n : null;
    }),
  };
}

/** One value per module, "a / b" when they differ. */
function distinct(modules: Raw[], key: string): number[] {
  return [
    ...new Set(
      modules
        .map((p) => numeric(p[key]))
        .filter((n): n is number => n != null && n > 0),
    ),
  ];
}

function moduleNames(
  modules: Raw[],
  key: string,
  names: Record<number, string>,
): string | null {
  const values = distinct(modules, key);
  return values.length
    ? values.map((v) => names[v] ?? `SMBIOS ${v}`).join(" / ")
    : null;
}

function readModules(m: MemoryDetails, modules: Raw[], arrays: Raw[]): void {
  m.installedBytes = sum(modules, "Capacity");
  m.slotsUsed = modules.length || null;
  m.slotsTotal = sum(arrays, "MemoryDevices");
  const speeds = modules.map((p) => numeric(p.ConfiguredClockSpeed));
  m.speedMHz =
    speeds.length && speeds.every((n) => n != null && n > 0)
      ? Math.min(...(speeds as number[]))
      : null;
  m.memoryType = moduleNames(modules, "SMBIOSMemoryType", MEMORY_TYPES);
  m.formFactor = moduleNames(modules, "FormFactor", FORM_FACTORS);
}

function readMemory({ raw }: WindowsInput): PerformanceResult {
  if (!raw.memory) return {};
  const m = emptyMemory("windows"),
    r = obj(raw.memory),
    c = obj(r.counters);
  m.availableBytes = numeric(c.AvailableBytes);
  m.committedBytes = numeric(c.CommittedBytes);
  m.commitLimitBytes = numeric(c.CommitLimit);
  m.pagedPoolBytes = numeric(c.PoolPagedBytes);
  m.nonpagedPoolBytes = numeric(c.PoolNonpagedBytes);
  const cached = [
    "StandbyCacheCoreBytes",
    "StandbyCacheNormalPriorityBytes",
    "StandbyCacheReserveBytes",
    "ModifiedPageListBytes",
  ].map((k) => numeric(c[k]));
  m.cachedBytes = cached.every((n) => n != null)
    ? cached.reduce<number>((a, b) => a + b!, 0)
    : null;
  readModules(m, arr(r.modules), arr(r.arrays));
  const visible = scale(r.visibleKb, 1024);
  m.hardwareReservedBytes =
    m.installedBytes != null && visible != null && m.installedBytes >= visible
      ? m.installedBytes - visible
      : null;
  return { memory: m };
}

function readDisk(d: Raw, { previous, sample }: WindowsInput): PhysicalDisk {
  const v = emptyDisk(String(d.id));
  for (const key of ["model", "media", "bus"] as const) v[key] = str(d[key]);
  for (const key of [
    "capacityBytes",
    "formattedBytes",
    "readBps",
    "writeBps",
  ] as const)
    v[key] = numeric(d[key]);
  v.system = typeof d.system === "boolean" ? d.system : null;
  v.pagefile = typeof d.pagefile === "boolean" ? d.pagefile : null;
  const idle = numeric(d.idle);
  v.activePercent = idle != null && idle <= 100 ? 100 - idle : null;
  const ticks = numeric(d.latencyTicks),
    ops = numeric(d.latencyOperations),
    frequency = numeric(d.frequency);
  if (ticks != null && ops != null) {
    sample.disks[v.id] = [ticks, ops];
    const delta = difference([ticks, ops], previous?.disks[v.id]);
    if (delta && delta[1] > 0 && frequency != null && frequency > 0)
      v.latencyMs = (delta[0] / frequency / delta[1]) * 1000;
  }
  return v;
}

function readDisks(input: WindowsInput): PerformanceResult {
  if (!Array.isArray(input.raw.disks)) return {};
  return {
    devices: input.raw.disks
      .map(obj)
      .filter((d) => str(d.id) != null)
      .map((d) => readDisk(d, input)),
  };
}

function readAdapter(a: Raw): AdapterDetails {
  const d = emptyAdapter();
  for (const k of ["model", "type", "mac", "duplex"] as const) d[k] = str(a[k]);
  for (const k of ["ipv4", "ipv6", "dns"] as const)
    d[k] = Array.isArray(a[k])
      ? (a[k] as string[]).filter((v) => str(v) != null)
      : null;
  d.linkMbps = numeric(a.linkMbps);
  return d;
}

function readNetwork({ raw }: WindowsInput): PerformanceResult {
  if (!Array.isArray(raw.network)) return {};
  const adapters: Record<string, AdapterDetails> = {};
  const adapterStates: Record<string, string> = {};
  for (const a of arr(raw.network)) {
    if (!str(a.name)) continue;
    const name = String(a.name);
    adapters[name] = readAdapter(a);
    adapterStates[name] = str(a.state)?.toUpperCase() ?? "UNKNOWN";
  }
  return { adapters, adapterStates };
}

const SECTIONS = [readCpu, readMemory, readDisks, readNetwork];

/** Reads what the Windows details script printed. */
export function parseWindowsPerformance(
  output: string,
  previous: PerformanceSample | undefined,
  sample: PerformanceSample,
): PerformanceResult {
  const raw = json(output);
  if (!raw || typeof raw !== "object") return {};
  return Object.assign(
    {},
    ...SECTIONS.map((read) => read({ raw, previous, sample })),
  );
}
