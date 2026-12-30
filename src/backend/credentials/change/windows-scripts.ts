/**
 * The same work on Windows hosts with OpenSSH, in PowerShell. Only a fixed
 * line is in argv. Values come in over stdin and go straight to .NET calls,
 * so neither the process list nor PowerShell's own logging sees a password.
 */
import { powerShellCommand } from "../../hosts/commands.js";
import { toBase64 } from "../../hosts/scripts/text.js";

const BOOT = `$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
$r=New-Object IO.StreamReader([Console]::OpenStandardInput(),(New-Object Text.UTF8Encoding($false)))
$v=@{}
while(($l=$r.ReadLine()) -and $l -ne '.'){$p=$l.Split(' ');$v[$p[0]]=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p[1]))}
& ([ScriptBlock]::Create($r.ReadToEnd())) $v`;

/** The command line and stdin that run a script with values it may use. */
export function windowsScript(
  script: string,
  values: Record<string, string> = {},
): { command: string; stdin: string } {
  const lines = Object.entries(values).map(
    ([name, value]) => `${name} ${toBase64(value)}`,
  );
  return {
    command: powerShellCommand(BOOT),
    stdin: `${[...lines, "."].join("\n")}\n${script}\n`,
  };
}

const HEAD = `param($v)
$me = [Security.Principal.WindowsIdentity]::GetCurrent()
$parts = $me.Name.Split('\\')
$name = $parts[-1]
$local = $parts[0] -eq $env:COMPUTERNAME
$admin = ([Security.Principal.WindowsPrincipal]$me).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$conf = @()
try { $conf = @([IO.File]::ReadAllLines((Join-Path $env:ProgramData 'ssh\\sshd_config')) | Where-Object { $_ -notmatch '^\\s*#' }) } catch {}
$shared = $admin -and ($conf.Count -eq 0 -or @($conf -match 'administrators_authorized_keys').Count -gt 0)
$file = if ($shared) { Join-Path $env:ProgramData 'ssh\\administrators_authorized_keys' } else { Join-Path $env:USERPROFILE '.ssh\\authorized_keys' }
function Fail($why) { [Console]::Out.WriteLine("fail=$why"); exit 1 }
function Say($key, $value) { [Console]::Out.WriteLine("$key=$value") }
function Test-Key($line, $type, $body) {
  if (-not $type -or $line -match '^\\s*#') { return $false }
  $w = @($line.Trim() -split '\\s+')
  for ($i = 0; $i -lt $w.Count - 1; $i++) {
    if ($w[$i] -ceq $type -and $w[$i + 1] -ceq $body) { return -not ($i -gt 0 -and $w[0] -match 'cert-authority') }
  }
  return $false
}
$keys = @(if ([IO.File]::Exists($file)) { [IO.File]::ReadAllLines($file) })
function Write-Keys($lines) {
  $temp = $null
  try {
    $dir = Split-Path $file
    if (-not [IO.Directory]::Exists($dir)) { [void][IO.Directory]::CreateDirectory($dir) }
    $temp = Join-Path $dir ".termix-keys.$PID"
    [IO.File]::WriteAllText($temp, (@($lines | ForEach-Object { "$_\`n" }) -join ''), (New-Object Text.UTF8Encoding($false)))
    if ([IO.File]::Exists($file)) {
      $was = [IO.File]::GetAccessControl($file, 'Access').GetSecurityDescriptorSddlForm('Access')
      [IO.File]::Replace($temp, $file, [NullString]::Value)
      # Replace keeps who may read it, but writes inherited rights down as the file's own.
      try {
        $acl = New-Object Security.AccessControl.FileSecurity
        $acl.SetSecurityDescriptorSddlForm($was, 'Access')
        [IO.File]::SetAccessControl($file, $acl)
      } catch {}
    } else {
      if ($shared) { & icacls.exe $temp /inheritance:r /grant '*S-1-5-32-544:F' /grant '*S-1-5-18:F' | Out-Null }
      [IO.File]::Move($temp, $file)
    }
  } catch {
    if ($temp) { try { [IO.File]::Delete($temp) } catch {} }
    Fail 'keys-write'
  }
}
`;

export const WINDOWS_INSPECT = `${HEAD}
function Setting($key) {
  foreach ($l in $conf) {
    if ($l -match '^\\s*Match\\s') { break }
    if ($l -match "^\\s*$key\\s+(\\S+)") { return $Matches[1].ToLower() }
  }
  return ''
}
Say 'os' 'Windows'
Say 'user' $name
Say 'root' $(if ($admin) { 'root' } else { '' })
if ($local) { Say 'local' 1 }
foreach ($l in $keys) {
  if (Test-Key $l $v.newType $v.newBody) { Say 'new' 1 }
  if (Test-Key $l $v.oldType $v.oldBody) { Say 'old' 1 }
}
Say 'writable' 1
Say 'passwords' (Setting 'PasswordAuthentication')
Say 'methods' (Setting 'AuthenticationMethods')
$pc = [ADSI]"WinNT://$env:COMPUTERNAME,computer"
try { Say 'mindays' ([math]::Ceiling([double]$pc.MinPasswordAge.Value / 86400)) } catch {}
try { if ([int]$pc.MaxBadPasswordsAllowed.Value -gt 0) { Say 'lockout' 1 } } catch {}
Say 'settool' 1
Say 'end' 1
`;

export const WINDOWS_ADD_KEY = `${HEAD}
$prefix = ''
foreach ($l in $keys) {
  if (Test-Key $l $v.newType $v.newBody) { Say 'had' 1; Say 'end' 1; exit 0 }
  if (-not $prefix -and (Test-Key $l $v.oldType $v.oldBody)) {
    $prefix = $l.Substring(0, $l.IndexOf($v.oldBody)).TrimEnd()
    $prefix = $prefix.Substring(0, $prefix.Length - $v.oldType.Length)
  }
}
Write-Keys ($keys + ($prefix + $v.line))
Say 'end' 1
`;

export const WINDOWS_DROP_KEY = `${HEAD}
if ($v.keepType -and -not @($keys | Where-Object { Test-Key $_ $v.keepType $v.keepBody }).Count) { Fail 'new-key-missing' }
$left = @($keys | Where-Object { -not (Test-Key $_ $v.goneType $v.goneBody) })
if ($left.Count -ne $keys.Count) { Write-Keys $left; Say 'old' 1 }
Say 'end' 1
`;

export const WINDOWS_SET_PASSWORD = `${HEAD}
if (-not $local) { Fail 'password-tool' }
if (-not $admin -and -not $v.current) { Fail 'no-root' }
try {
  if ($admin) {
    $secure = New-Object Security.SecureString
    foreach ($c in $v.next.ToCharArray()) { $secure.AppendChar($c) }
    Set-LocalUser -Name $name -Password $secure
  } else {
    ([ADSI]"WinNT://$env:COMPUTERNAME/$name,user").ChangePassword($v.current, $v.next)
  }
} catch {
  $e = $_.Exception
  while ($e.InnerException) { $e = $e.InnerException }
  # The second one is NERR_PasswordTooShort: length, history, age and the rest.
  if ($e.GetType().Name -eq 'InvalidPasswordException' -or $e.HResult -eq -2147022651) { Fail 'policy' }
  Fail 'password-tool'
}
Say 'end' 1
`;
