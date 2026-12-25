/**
 * One stats sample of a Windows host as one PowerShell script. Each part
 * prints `@@NAME` and then JSON (or the raw output of a tool), so one part
 * that fails leaves the rest. Works in Windows PowerShell 5.1 and 7, as a
 * normal user or an administrator. Nothing is read by a localized name.
 */
import type { SampleFact, SamplePart } from "./sample.js";

export interface WindowsSampleOptions {
  parts: ReadonlySet<SamplePart>;
  facts: ReadonlySet<SampleFact>;
  /** The NVIDIA queries, which belong to the GPU collector. */
  nvidia: { gpus: string; processes: string };
  /** The hardware details script, which belongs to its collector. */
  performance?: string;
  /** What an earlier sample found. Unknown makes the script find out. */
  wmi?: boolean;
}

/** ASCII only, and no backticks, so it travels the same in every codepage. */
const PRELUDE = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$global:ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch {}
function want($n) { $WANT -contains $n }
function section($n, $o) { "@@$n"; ConvertTo-Json -InputObject $o -Compress -Depth 5 }
function refused($e) {
 "$($e.Exception.NativeErrorCode)" -eq 'AccessDenied' -or $e.Exception -is [UnauthorizedAccessException] -or "$($e.FullyQualifiedErrorId)" -match 'Unauthorized|AccessDenied|PermissionDenied'
}
`;

// WMI refuses a normal user over SSH and takes 5 seconds to say so for every
// question, so ask once and then answer the rest here.
const ACCESS = String.raw`
if ($null -eq $WMI) {
 $WMI = $true
 $me = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
 if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  try { $null = Get-CimInstance Win32_ComputerSystem -ErrorAction Stop } catch { $WMI = -not (refused $_) }
 }
}
if (-not $WMI) {
 $deny = { [CmdletBinding()] param($ClassName, $Namespace, $Property, $DiskNumber, [Parameter(ValueFromPipeline=$true)]$Item)
  end { Write-Error -Exception (New-Object UnauthorizedAccessException) -Category PermissionDenied } }
 foreach ($n in 'Get-CimInstance', 'Get-PhysicalDisk', 'Get-Disk', 'Get-Partition', 'Get-Volume') { Set-Item -Path "function:$n" -Value $deny }
}
section 'WMI' @{allowed=$WMI}
`;

// Two readings half a second apart give CPU use now. The idle process holds
// the idle time, so no performance counter is needed.
const PROCESSES = String.raw`
function snapshot($full) {
 $fields = 'Handle','ProcessId','KernelModeTime','UserModeTime'
 if ($full) { $fields += 'ParentProcessId','Name','CommandLine','WorkingSetSize','ThreadCount','HandleCount' }
 $rows = @(Get-CimInstance -ClassName Win32_Process -Property $fields)
 if ($rows.Count -eq 0) {
  $rows = @(Get-Process | ForEach-Object { New-Object PSObject -Property @{ProcessId=$_.Id; KernelModeTime=$_.TotalProcessorTime.Ticks; UserModeTime=0; Name=$_.ProcessName; WorkingSetSize=$_.WorkingSet64; ThreadCount=$_.Threads.Count; HandleCount=$_.HandleCount} })
 }
 $rows
}
$cores = [int](Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors
if ($cores -lt 1) { $cores = [Environment]::ProcessorCount }
$first = @{}
foreach ($p in (snapshot $false)) { $first[[int]$p.ProcessId] = [double]$p.KernelModeTime + [double]$p.UserModeTime }
$clock = [Diagnostics.Stopwatch]::StartNew()
Start-Sleep -Milliseconds 500
$now = @(snapshot $true)
$ticks = [double]$clock.Elapsed.Ticks
$idle = 0; $busy = 0
$used = @(foreach ($p in $now) {
 $id = [int]$p.ProcessId
 $d = 0
 if ($first.ContainsKey($id)) { $d = [double]$p.KernelModeTime + [double]$p.UserModeTime - $first[$id] }
 if ($d -lt 0) { $d = 0 }
 if ($id -eq 0) { $idle = $d } else { $busy += $d; New-Object PSObject -Property @{p=$p; d=$d} }
})
$percent = $null
if ($ticks -gt 0 -and $now.Count -gt 0) {
 if ($idle -gt 0) { $percent = 100 * (1 - $idle / ($ticks * $cores)) } else { $percent = 100 * $busy / ($ticks * $cores) }
 $percent = [math]::Max(0, [math]::Min(100, $percent))
}
$threads = ($now | Measure-Object ThreadCount -Sum).Sum
$handles = ($now | Measure-Object HandleCount -Sum).Sum
section 'CPU' @{percent=$percent; cores=$cores; processes=$used.Count; threads=$threads; handles=$handles}
if (want 'processes') {
 $top = @($used | Sort-Object @{Expression={$_.d}; Descending=$true}, @{Expression={[double]$_.p.WorkingSetSize}; Descending=$true} | Select-Object -First 10 | ForEach-Object {
  $p = $_.p; $user = ''
  if ($p -is [Microsoft.Management.Infrastructure.CimInstance]) {
   $owner = Invoke-CimMethod -InputObject $p -MethodName GetOwner
   if ($owner.ReturnValue -eq 0) { $user = [string]$owner.User }
  }
  $line = [string]$p.CommandLine
  if (-not $line) { $line = [string]$p.Name }
  if ($line.Length -gt 50) { $line = $line.Substring(0, 50) }
  @{pid=[int]$p.ProcessId; ppid=[int]$p.ParentProcessId; user=$user; cpu=[math]::Round(100 * $_.d / $ticks, 1); ws=[double]$p.WorkingSetSize; command=$line}
 })
 section 'PROC' @{top=$top}
}
`;

// .NET for disks and adapters, which every user may read.
const BASICS = String.raw`
$os = Get-CimInstance Win32_OperatingSystem
$name = [string]$os.Caption
if (-not $name) {
 # The registry still says Windows 10 on Windows 11.
 $name = [string](Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion').ProductName
 if ([Environment]::OSVersion.Version.Build -ge 22000) { $name = $name -replace '^Windows 10', 'Windows 11' }
}
$up = [Diagnostics.Stopwatch]::GetTimestamp() / [Diagnostics.Stopwatch]::Frequency
if ($os.LastBootUpTime) { $up = ((Get-Date) - $os.LastBootUpTime).TotalSeconds }
section 'HOST' @{hostname=$env:COMPUTERNAME; os=$name.Trim(); kernel=[Environment]::OSVersion.Version.ToString(); arch=$env:PROCESSOR_ARCHITECTURE; uptime=$up}
$mem = @{totalKb=$os.TotalVisibleMemorySize; freeKb=$os.FreePhysicalMemory}
if (-not $mem.totalKb) {
 Add-Type -AssemblyName Microsoft.VisualBasic
 $info = New-Object Microsoft.VisualBasic.Devices.ComputerInfo
 $mem = @{totalKb=[math]::Floor($info.TotalPhysicalMemory / 1024); freeKb=[math]::Floor($info.AvailablePhysicalMemory / 1024)}
}
try { $mem.pagefile = @(Get-CimInstance Win32_PageFileUsage -ErrorAction Stop | ForEach-Object { @{mb=[double]$_.AllocatedBaseSize; used=[double]$_.CurrentUsage} }) } catch {}
section 'MEM' $mem
section 'DISK' @{disks=@([IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' -and $_.IsReady } | ForEach-Object { @{drive=$_.Name.TrimEnd('\'); type=$_.DriveFormat; total=$_.TotalSize; free=$_.TotalFreeSpace} })}
section 'NET' @{adapters=@([Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | Where-Object { $_.OperationalStatus -eq 'Up' -and $_.NetworkInterfaceType -ne 'Loopback' -and $_.NetworkInterfaceType -ne 'Tunnel' } | ForEach-Object {
 $traffic = $_.GetIPStatistics()
 $props = $_.GetIPProperties()
 $ip = @($props.UnicastAddresses | Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' })[0]
 @{name=$_.Name; ip=[string]$ip.Address; rx=$traffic.BytesReceived; tx=$traffic.BytesSent; main=($props.GatewayAddresses.Count -gt 0)}
})}
`;

// netstat works for every user. Its state words are translated, so a
// listening socket is told apart by its empty remote address instead.
const PORTS = String.raw`
"@@NETSTAT"
& "$env:SystemRoot\System32\netstat.exe" -ano
"@@PIDS"
foreach ($p in $now) { "$($p.ProcessId) $($p.Name)" }
`;

// From the registry, which every user may read and which does not need the
// NetSecurity cmdlets.
const FIREWALL = String.raw`
$base = 'HKLM:\SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy'
$policy = 'HKLM:\SOFTWARE\Policies\Microsoft\WindowsFirewall'
$count = @{Domain=0; Private=0; Public=0}
foreach ($path in "$base\FirewallRules", "$policy\FirewallRules") {
 $key = Get-Item -LiteralPath $path
 if (-not $key) { continue }
 foreach ($n in $key.GetValueNames()) {
  $v = [string]$key.GetValue($n)
  if ($v -notlike '*|Active=TRUE|*' -or $v -notlike '*|Dir=In|*') { continue }
  $found = [regex]::Matches($v, '\|Profile=(\w+)')
  $for = @('Domain', 'Private', 'Public')
  if ($found.Count) { $for = @($found | ForEach-Object { $_.Groups[1].Value }) }
  foreach ($f in $for) { if ($count.ContainsKey($f)) { $count[$f]++ } }
 }
}
$local = @{Domain='DomainProfile'; Private='StandardProfile'; Public='PublicProfile'}
$profiles = @(foreach ($n in 'Domain', 'Private', 'Public') {
 $own = Get-ItemProperty -LiteralPath "$base\$($local[$n])"
 $set = Get-ItemProperty -LiteralPath "$policy\$($n)Profile"
 $on = $own.EnableFirewall
 if ($null -ne $set.EnableFirewall) { $on = $set.EnableFirewall }
 $in = $own.DefaultInboundAction
 if ($null -ne $set.DefaultInboundAction) { $in = $set.DefaultInboundAction }
 $enabled = $null
 if ($null -ne $on) { $enabled = [bool]$on }
 @{name=$n; enabled=$enabled; block=($in -ne 0); rules=$count[$n]}
})
section 'FIREWALL' @{stopped=((Get-Service mpssvc).Status -eq 'Stopped'); profiles=$profiles}
`;

const TEMPERATURE = String.raw`
try {
 $zones = @(Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop)
 section 'TEMP' @{zones=@($zones | ForEach-Object { @{name=$_.InstanceName; kelvin10=$_.CurrentTemperature} })}
} catch { section 'TEMP' @{refused=(refused $_)} }
`;

// SSH logins come from the OpenSSH log, which has the address. Console and
// remote desktop logins need the Security log, so an administrator or an
// event log reader.
const LOGINS = String.raw`
function stamp($t) { $t.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ', [Globalization.CultureInfo]::InvariantCulture) }
function fields($e) {
 $d = @{}
 foreach ($x in ([xml]$e.ToXml()).Event.EventData.Data) { $d[$x.Name] = $x.'#text' }
 $d
}
$me = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
$reader = $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) -or $me.IsInRole((New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-573'))
$lines = $null
try {
 $lines = @(Get-WinEvent -LogName 'OpenSSH/Operational' -MaxEvents 300 -ErrorAction Stop | ForEach-Object {
  $text = [string]$_.Properties[1].Value
  if ($text -match '(Accepted \S+|Failed password) for ') { @{time=(stamp $_.TimeCreated); text=$text} }
 })
} catch {}
if ($reader) {
 $good = "*[System[(EventID=4624)] and EventData[Data[@Name='LogonType']='2' or Data[@Name='LogonType']='10' or Data[@Name='LogonType']='11']]"
 $ok = @(Get-WinEvent -LogName Security -FilterXPath $good -MaxEvents 60 | ForEach-Object {
  $d = fields $_
  if ($d.TargetUserSid -notmatch '^S-1-5-(18|19|20|90-|96-)' -and $d.TargetUserName -notlike '*$') {
   @{user=$d.TargetUserName; ip=$d.IpAddress; time=(stamp $_.TimeCreated)}
  }
 })
 $bad = @(Get-WinEvent -LogName Security -FilterXPath '*[System[(EventID=4625)]]' -MaxEvents 10 | ForEach-Object {
  $d = fields $_
  @{user=$d.TargetUserName; ip=$d.IpAddress; time=(stamp $_.TimeCreated)}
 })
 section 'LOGINS' @{ok=$ok; failed=$bad; ssh=$lines}
} else {
 section 'LOGINS' @{ssh=$lines; refused=($null -eq $lines)}
}
`;

// What Windows Update already found. Never searches online or installs.
const UPDATES = String.raw`
$u = @{pending=$null; security=$null}
try {
 $search = (New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher()
 $search.Online = $false
 $found = $search.Search('IsInstalled=0 and IsHidden=0')
 $u.pending = $found.Updates.Count
 $u.security = @($found.Updates | Where-Object { @($_.Categories | ForEach-Object { $_.CategoryID }) -contains '0fa1201d-4330-4fa8-8ae9-b877473b6441' }).Count
} catch {}
$u.reboot = (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending') -or (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired')
section 'UPDATES' $u
`;

/**
 * NVIDIA cards from nvidia-smi, every other adapter from the GPU counters.
 * Vendor 0x1414 is Microsoft's software adapter.
 */
function gpuScript(nvidia: WindowsSampleOptions["nvidia"]): string {
  return String.raw`
$smi = (Get-Command nvidia-smi.exe -CommandType Application | Select-Object -First 1).Source
if ($smi) {
 "@@NVIDIA"
 & $smi '--query-gpu=${nvidia.gpus}' '--format=csv,noheader,nounits'
 '---'
 & $smi '--query-compute-apps=${nvidia.processes}' '--format=csv,noheader,nounits'
}
$memory = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory)
$engines = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine)
$seen = @{}
$cards = @(Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\DirectX' | ForEach-Object { Get-ItemProperty -LiteralPath $_.PSPath } | Where-Object { $_.Description -and $_.VendorId -ne 0x1414 -and -not ($smi -and $_.VendorId -eq 0x10de) } | ForEach-Object {
 $luid = [int64]$_.AdapterLuid
 $id = 'luid_0x{0:X8}_0x{1:X8}' -f [int64][math]::Floor($luid / 4294967296), ($luid -band 4294967295)
 $mine = @($memory | Where-Object { $_.Name -like "$id*" })
 if ($memory.Count -gt 0 -and $mine.Count -eq 0) { return }
 if ($memory.Count -eq 0 -and $seen.ContainsKey($_.Description)) { return }
 $seen[$_.Description] = $true
 $busy = $null; $held = $null
 if ($mine.Count) { $held = ($mine | Measure-Object DedicatedUsage -Sum).Sum }
 $own = @($engines | Where-Object { $_.Name -like "*$id*" })
 if ($own.Count) { $busy = ($own | Group-Object { $_.Name -replace '^pid_\d+_', '' } | ForEach-Object { ($_.Group | Measure-Object UtilizationPercentage -Sum).Sum } | Measure-Object -Maximum).Maximum }
 @{id=$id; name=$_.Description; busy=$busy; used=$held; total=$_.DedicatedVideoMemory}
})
section 'ADAPTERS' @{cards=$cards}
`;
}

/** Builds the script. Send it with `execPowerShell()`. */
export function buildWindowsScript(options: WindowsSampleOptions): string {
  const { parts, facts } = options;
  const want = [
    ...(parts.has("processes") ? ["processes"] : []),
    ...(facts.has("ports") ? ["ports"] : []),
  ];
  const lines = [
    `$WANT = @(${want.map((name) => `'${name}'`).join(",")})`,
    PRELUDE,
    `$WMI = ${options.wmi === undefined ? "$null" : `$${options.wmi}`}`,
    ACCESS,
    PROCESSES,
    BASICS,
  ];
  if (facts.has("ports")) lines.push(PORTS);
  if (facts.has("firewall")) lines.push(FIREWALL);
  if (parts.has("temperature")) lines.push(TEMPERATURE);
  if (facts.has("login_stats")) lines.push(LOGINS);
  // Slow or able to hang, so they come last and everything before is kept.
  if (options.performance)
    lines.push('"@@PERF"', "& {", options.performance, "}");
  if (parts.has("gpu")) lines.push(gpuScript(options.nvidia));
  if (facts.has("updates")) lines.push(UPDATES);
  lines.push('"@@END"');
  return lines.join("\n");
}
