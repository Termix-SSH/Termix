/**
 * The Windows side of updates. Windows lets a remote login search for updates
 * but not install them, so a task running as SYSTEM does that. The task also
 * goes on when the connection or Termix stops.
 */
import type { UpdatePackage } from "../../../../types/host-metrics/upkeep.js";
import { sampleSections } from "../../../hosts/scripts/index.js";

const TOKEN_RE = /^[0-9a-f]{24}$/;

function named(token: string): string {
  if (!TOKEN_RE.test(token)) throw new Error("Bad update token");
  return `termix-update-${token}`;
}

/**
 * Software only, without optional previews. A step to a newer Windows has its
 * own category and is left out.
 */
const SEARCH = String.raw`
$session = New-Object -ComObject Microsoft.Update.Session
$found = $session.CreateUpdateSearcher().Search("IsInstalled=0 and IsHidden=0 and BrowseOnly=0 and Type='Software'")
$updates = @($found.Updates | Where-Object { @($_.Categories | ForEach-Object { $_.CategoryID }) -notcontains '3689bdc8-b205-4af4-8d4a-a63924c5e9d5' })
function isSecurity($u) { @($u.Categories | ForEach-Object { $_.CategoryID }) -contains '0fa1201d-4330-4fa8-8ae9-b877473b6441' }
`;

const ADMIN = `([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)`;

const PRELUDE = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
`;

export function windowsCheckScript(): string {
  return `${PRELUDE}
'@@NAME'; $env:COMPUTERNAME
'@@ADMIN'; ${ADMIN}
try {${SEARCH}
$list = @($updates | ForEach-Object { @{ t = [string]$_.Title; s = [bool](isSecurity $_) } })
'@@LIST'; ConvertTo-Json -Compress -InputObject $list
} catch { '@@ERROR'; [string]$_.Exception.Message }
'@@END'`;
}

/** Runs as SYSTEM. One update at a time, so the log shows how far it is. */
const INSTALL = String.raw`
$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$utf8 = New-Object System.Text.UTF8Encoding $false
function say($text) { [IO.File]::AppendAllText("$dir\log", "$text${"`"}n", $utf8) }
$code = 1
try {
 say 'Searching for updates'
 ${SEARCH}
 if ($securityOnly) { $updates = @($updates | Where-Object { isSecurity $_ }) }
 $total = $updates.Count; $n = 0; $failed = 0; $restart = $false
 if ($total -eq 0) { say 'Nothing to install' }
 foreach ($update in $updates) {
  $n++
  say "($n/$total) $($update.Title)"
  try {
   if (-not $update.EulaAccepted) { $update.AcceptEula() }
   $one = New-Object -ComObject Microsoft.Update.UpdateColl
   [void]$one.Add($update)
   if (-not $update.IsDownloaded) {
    $downloader = $session.CreateUpdateDownloader()
    $downloader.Updates = $one
    [void]$downloader.Download()
   }
   $installer = $session.CreateUpdateInstaller()
   $installer.Updates = $one
   $result = $installer.Install()
   if ($result.RebootRequired) { $restart = $true }
   if ($result.ResultCode -eq 2 -or $result.ResultCode -eq 3) { say '  Installed' }
   else { $failed++; say ('  Failed with 0x{0:X8}' -f $result.HResult) }
  } catch { $failed++; say "  Failed: $($_.Exception.Message)" }
 }
 if ($restart) { say 'Windows needs a restart to finish' }
 if ($failed -gt 0) { say "Error: $failed of $total updates could not be installed" } else { $code = 0 }
} catch { say "Error: $($_.Exception.Message)" }
[IO.File]::WriteAllText("$dir\exit", "$code")
`;

/**
 * The folder is inside the Windows temp folder, which SYSTEM owns, and only
 * administrators get into it.
 */
export function windowsStartScript(
  token: string,
  securityOnly: boolean,
): string {
  const name = named(token);
  return `${PRELUDE}
if (-not (${ADMIN})) { 'SCRIPT_ERR:This needs a login that is an administrator'; exit 1 }
Get-ChildItem "$env:SystemRoot\\Temp" -Directory -Filter 'termix-update-*' -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-2) } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
$dir = "$env:SystemRoot\\Temp\\${name}"
[void](New-Item -ItemType Directory -Path $dir)
$acl = New-Object System.Security.AccessControl.DirectorySecurity
$acl.SetAccessRuleProtection($true, $false)
foreach ($sid in 'S-1-5-18', 'S-1-5-32-544') {
 $who = New-Object System.Security.Principal.SecurityIdentifier $sid
 $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($who, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')))
}
Set-Acl -Path $dir -AclObject $acl
$body = @'
$securityOnly = $${securityOnly ? "true" : "false"}
${INSTALL}
'@
[IO.File]::WriteAllText("$dir\\log", '')
[IO.File]::WriteAllText("$dir\\run.ps1", $body)
$run = New-ScheduledTaskAction -Execute "$env:SystemRoot\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \`"$dir\\run.ps1\`""
$as = New-ScheduledTaskPrincipal -UserId 'S-1-5-18' -RunLevel Highest
$how = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 12)
[void](Register-ScheduledTask -TaskName '${name}' -Action $run -Principal $as -Settings $how)
Start-ScheduledTask -TaskName '${name}'
'started'`;
}

const FOLLOW_BYTES = 256 * 1024;

/** The same answer as the POSIX `followScript`. */
export function windowsFollowScript(token: string, offset: number): string {
  const name = named(token);
  const from = Math.max(0, Math.trunc(offset));
  return `${PRELUDE}
$dir = "$env:SystemRoot\\Temp\\${name}"
if (-not (Test-Path $dir)) { '@@GONE'; '1'; exit 0 }
$state = (Get-ScheduledTask -TaskName '${name}' -ErrorAction SilentlyContinue).State
'@@BEAT'; if ("$state" -eq 'Running' -or "$state" -eq 'Queued') { [DateTime]::UtcNow.Ticks } else { 'stopped' }
'@@CODE'; if (Test-Path "$dir\\exit") { [IO.File]::ReadAllText("$dir\\exit") }
$file = [IO.File]::Open("$dir\\log", 'Open', 'Read', 'ReadWrite')
$size = $file.Length
$n = [Math]::Min($size - ${from}, ${FOLLOW_BYTES})
'@@NEXT'; ${from} + [Math]::Max($n, 0)
'@@SIZE'; $size
'@@LOG'
if ($n -gt 0) {
 $bytes = New-Object byte[] $n
 [void]$file.Seek(${from}, 'Begin')
 $read = $file.Read($bytes, 0, $n)
 [Console]::Out.Write([Text.Encoding]::UTF8.GetString($bytes, 0, $read))
}
$file.Close()
exit 0`;
}

export function windowsForgetScript(token: string): string {
  const name = named(token);
  return `$ErrorActionPreference = 'SilentlyContinue'
Unregister-ScheduledTask -TaskName '${name}' -Confirm:$false
Remove-Item -Recurse -Force "$env:SystemRoot\\Temp\\${name}"
exit 0`;
}

export interface WindowsCheck {
  name: string;
  admin: boolean;
  packages: UpdatePackage[];
  security: UpdatePackage[] | null;
  error: string | null;
}

export function parseWindowsCheck(stdout: string): WindowsCheck {
  const text = sampleSections(stdout);
  let rows: Array<{ t?: unknown; s?: unknown }> = [];
  try {
    const parsed: unknown = JSON.parse(text.LIST || "[]");
    // PowerShell can turn a list of one into the thing itself.
    rows = Array.isArray(parsed) ? parsed : [parsed as object];
  } catch {
    // Left empty, and the missing list is an error below.
  }
  const packages: UpdatePackage[] = [];
  const security: UpdatePackage[] = [];
  for (const row of rows) {
    const title = String(row.t ?? "").trim();
    if (!title) continue;
    const kb = /\bKB\d+\b/.exec(title)?.[0] ?? "";
    const entry = { name: title, from: null, to: kb };
    packages.push(entry);
    if (row.s === true) security.push(entry);
  }
  return {
    name: (text.NAME ?? "").trim(),
    admin: /true/i.test(text.ADMIN ?? ""),
    packages,
    security: security.length > 0 ? security : null,
    error:
      text.ERROR?.trim() ||
      (text.LIST === undefined ? "Windows Update did not answer" : null),
  };
}
