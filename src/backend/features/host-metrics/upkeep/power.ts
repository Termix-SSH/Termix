/** Restarting and shutting down a host, and knowing when it is back. */
import { errLine } from "../../../hosts/scripts/index.js";

export type PowerAction = "restart" | "shutdown";

/** What tells one start of a host from the next. */
export type BootMark = string;

/**
 * Linux has an id for each start. Containers share it with their host, so the
 * start time of the first process is in there too. The rest have a start time.
 */
export const BOOT_SCRIPT = `case "$(uname -s)" in
Linux) printf 'id:%s:%s\\n' "$(cat /proc/sys/kernel/random/boot_id 2>/dev/null)" "$(sed 's/^.*) //' /proc/1/stat 2>/dev/null | awk '{print $20}')" ;;
*) printf 'at:%s\\n' "$(sysctl -n kern.boottime 2>/dev/null | sed 's/^[^0-9]*\\([0-9]*\\).*/\\1/')" ;;
esac`;

export const WINDOWS_BOOT_SCRIPT = `'at:' + [Math]::Floor(((Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime() - [DateTime]'1970-01-01').TotalSeconds)`;

export function readBootMark(stdout: string): BootMark | null {
  const line = stdout
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => /^(id|at):/.test(entry));
  return line && !/^(id:+|at:)$/.test(line) ? line : null;
}

/** A start time moves a little when the clock is set. */
const CLOCK_SLACK_SECONDS = 20;

export function restartedSince(before: BootMark, now: BootMark): boolean {
  const seconds = (mark: BootMark) =>
    mark.startsWith("at:") ? Number(mark.slice(3)) : Number.NaN;
  const moved = Math.abs(seconds(now) - seconds(before));
  return Number.isNaN(moved) ? before !== now : moved > CLOCK_SLACK_SECONDS;
}

/** Run as root. Refuses while Termix still installs updates there. */
export function powerScript(action: PowerAction): string {
  const restart = action === "restart";
  return `has(){ command -v "$1" >/dev/null 2>&1; }
for d in /run/termix-update-* /var/run/termix-update-*; do
[ -d "$d" ] && [ ! -e "$d/exit" ] && [ -n "$(find "$d/beat" -mmin -2 2>/dev/null)" ] && { ${errLine("Updates are still being installed on this host")}; exit 1; }
done
case "$(uname -s)" in
Linux)
if [ -d /run/systemd/system ]; then systemctl ${restart ? "reboot" : "poweroff"}
elif has shutdown; then shutdown ${restart ? "-r" : "-P"} now
elif has ${restart ? "reboot" : "poweroff"}; then ${restart ? "reboot" : "poweroff"}
else ${errLine("This host has no command for that")}; exit 1; fi ;;
FreeBSD|OpenBSD|NetBSD|DragonFly) shutdown ${restart ? "-r" : "-p"} now ;;
Darwin) shutdown ${restart ? "-r" : "-h"} now ;;
*) ${errLine("Termix can't do this on this system")}; exit 1 ;;
esac`;
}

export function windowsPowerScript(action: PowerAction): string {
  return `if (Get-ScheduledTask -TaskName 'termix-update-*' -ErrorAction SilentlyContinue | Where-Object { "$($_.State)" -eq 'Running' }) { 'SCRIPT_ERR:Updates are still being installed on this host'; exit 1 }
$out = shutdown.exe ${action === "restart" ? "/r" : "/s"} /t 5 2>&1
if ($LASTEXITCODE -ne 0) { "SCRIPT_ERR:$out"; exit 1 }
exit 0`;
}
