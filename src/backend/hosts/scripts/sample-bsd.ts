/**
 * One stats sample of a Mac or a FreeBSD host (OPNsense and pfSense too) as
 * one POSIX sh script, in the same `@@NAME` sections as the Linux one. Works
 * in the macOS sh and the FreeBSD sh.
 */
import type { SampleFact, SamplePart } from "./sample.js";
import { shellQuote } from "./text.js";

export interface BsdSampleOptions {
  platform: "darwin" | "freebsd";
  parts: ReadonlySet<SamplePart>;
  facts: ReadonlySet<SampleFact>;
  /** Extra paths to read disk use for. */
  mounts?: string[];
  /** The NVIDIA queries, which belong to the GPU collector. */
  nvidia: { gpus: string; processes: string };
  /** macOS hardware details, which belong to their collector. */
  performance?: string;
  /** Read the physical disks of a FreeBSD host. */
  disks?: boolean;
}

const BASICS = `mark HOSTNAME; hostname
mark KERNEL; uname -r
mark ARCH; uname -m
mark NOW; date +%s
mark BOOT; sysctl -n kern.boottime
mark LOAD; sysctl -n vm.loadavg
mark CORES; sysctl -n hw.ncpu
mark IFCONFIG; ifconfig -a 2>/dev/null
mark NETSTAT; netstat -ibn 2>/dev/null
mark ROUTE; route -n get default 2>/dev/null
mark MOUNT; mount`;

// The second reading of top is the CPU use now, the first is since start.
const DARWIN = `mark OSNAME; echo "$(sw_vers -productName) $(sw_vers -productVersion)"
mark MEMSIZE; sysctl -n hw.memsize
mark VM; vm_stat
mark SWAP; sysctl -n vm.swapusage
mark TOP; top -l 2 -n 0 -s 1 2>/dev/null | grep 'CPU usage' | tail -n 1
mark BATTERY; pmset -g batt 2>/dev/null`;

const FREEBSD = `mark OSNAME
if [ -x /usr/local/sbin/opnsense-version ]; then /usr/local/sbin/opnsense-version
elif [ -r /etc/version ] && [ -r /etc/platform ]; then echo "pfSense $(cat /etc/version)"
else echo "FreeBSD $(freebsd-version -u 2>/dev/null || uname -r)"; fi
mark SYS; sysctl hw.model hw.pagesize hw.realmem vm.stats.vm.v_page_count vm.stats.vm.v_free_count vm.stats.vm.v_inactive_count vm.stats.vm.v_wire_count kstat.zfs.misc.arcstats.size kstat.zfs.misc.arcstats.c_min dev.cpu.0.freq hw.acpi.acline hw.acpi.battery.life 2>/dev/null
mark CPTIME; sysctl -n kern.cp_time
mark CPTIMES; sysctl -n kern.cp_times
mark SWAP; swapinfo -k 2>/dev/null
mark THREADS; ps -axH -o pid= 2>/dev/null | wc -l`;

// Command lines can hold line breaks, so none of them may look like a section.
// FreeBSD reads all of `-o pid=,ppid=` as one header, so one flag per column.
const PROCESSES = `mark PS; ps -axww -o pid= -o ppid= -o user= -o pcpu= -o pmem= -o state= -o command= 2>/dev/null | sed 's/^@@/ @@/'`;
const PROCESS_STATES = `mark STATES; ps -ax -o state=,command= 2>/dev/null | sed 's/^@@/ @@/'`;

const TEMPERATURE = `mark THERMAL; sysctl dev.cpu hw.acpi.thermal 2>/dev/null | grep '\\.temperature:'`;

const PORTS = {
  // netstat lists every socket, lsof names what this user may see.
  darwin: `mark SOCKETS; netstat -an -p tcp 2>/dev/null | grep LISTEN; netstat -an -p udp 2>/dev/null
mark LSOF; lsof -nP -iTCP -sTCP:LISTEN -iUDP -F pcPn 2>/dev/null`,
  freebsd: `mark SOCKSTAT; sockstat -46l 2>/dev/null`,
};

const LOGINS = {
  darwin: `mark LAST; last -20 2>/dev/null`,
  freebsd: `mark LAST; last -y -n 20 2>/dev/null || last -n 20 2>/dev/null
mark ZONE; (unset TZ; date +%z)
mark FAILED; grep 'Failed password' /var/log/auth.log 2>/dev/null | tail -n 10`,
};

/**
 * Runs as root when the login is, or with the saved sudo password. Never
 * tries sudo without one: every failed try is logged.
 */
function asRoot(name: string, script: string): string {
  return `mark ${name}; S=${shellQuote(script)}
if [ "$(id -u)" = 0 ]; then sh -c "$S"
elif [ -n "$TERMIX_PW" ]; then printf '%s\\n' "$TERMIX_PW" | sudo -k -S -p '' sh -c "$S" 2>/dev/null; fi`;
}

const PF = `o=$(/sbin/pfctl -s info 2>/dev/null) || exit 0
printf '%s\\n' "$o" | grep '^Status'
echo "rules $(/sbin/pfctl -s rules 2>/dev/null | grep -c .)"`;

const FIREWALL = {
  darwin: `mark ALF; /usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate 2>/dev/null
${asRoot("PF", PF)}`,
  freebsd: `mark LOADED; kldstat -q -m pf && echo pf; echo "ipfw $(sysctl -n net.inet.ip.fw.enable 2>/dev/null)"
${asRoot("PF", PF)}
${asRoot("IPFW", "/sbin/ipfw -q list 2>/dev/null | grep -c .")}`,
};

// What the system already knows. Nothing is refreshed or installed.
const UPDATES = {
  darwin: `mark UPDATES; defaults read /Library/Preferences/com.apple.SoftwareUpdate LastUpdatesAvailable 2>/dev/null`,
  freebsd: `mark UPDATES
k=$(freebsd-version -k 2>/dev/null); [ -n "$k" ] && echo "installed=$k"
if [ -x /usr/local/sbin/pkg ]; then
o=$($T /usr/local/sbin/pkg version -UvRL= 2>/dev/null) && echo "pending=$(printf '%s\\n' "$o" | grep -c '<')"
[ -r /var/db/pkg/vuln.xml ] && echo "security=$($T /usr/local/sbin/pkg audit -q 2>/dev/null | grep -c .)"
fi`,
};

/** NVIDIA cards, which FreeBSD has a driver for. */
function nvidiaScript(nvidia: BsdSampleOptions["nvidia"]): string {
  return `if command -v nvidia-smi >/dev/null 2>&1; then mark NVIDIA
$T nvidia-smi --query-gpu=${nvidia.gpus} --format=csv,noheader,nounits 2>/dev/null
echo ---
$T nvidia-smi --query-compute-apps=${nvidia.processes} --format=csv,noheader,nounits 2>/dev/null
fi`;
}

const DISPLAYS = {
  darwin: `mark DISPLAYS; system_profiler SPDisplaysDataType -json 2>/dev/null`,
  freebsd: `mark PCI; pciconf -lv 2>/dev/null`,
};

// A dead network share hangs df. Its -n answers from what the kernel already
// knows, for a run that timed out or one still stuck from before. macOS has no
// timeout, so there the next sample notices the stuck one.
const BSD_DF = `DH=; ps -axo state=,comm= 2>/dev/null | grep -q '^[DU].*[ /]df$' && DH=1
mark DF
[ -n "$DH" ] || { O=$($T df -ik 2>/dev/null); case $? in 124|137) DH=1 ;; *) printf '%s\\n' "$O" ;; esac; }
[ -z "$DH" ] || df -ikn 2>/dev/null
pdf(){ [ -n "$DH" ] || $T df -ik -- "$1" 2>/dev/null; }`;

/** Builds the script. Send it with `posixScript()`. */
export function buildBsdScript(options: BsdSampleOptions): string {
  const { platform, parts, facts } = options;
  const mounts = options.mounts ?? [];
  const lines = [
    `mark(){ printf '\\n@@%s\\n' "$1"; }`,
    `mark OS; uname -s`,
    `T=; command -v timeout >/dev/null 2>&1 && T="timeout 10"`,
    BASICS,
    platform === "darwin" ? DARWIN : FREEBSD,
    parts.has("processes") ? PROCESSES : PROCESS_STATES,
  ];
  if (parts.has("temperature") && platform === "freebsd")
    lines.push(TEMPERATURE);
  if (facts.has("ports")) lines.push(PORTS[platform]);
  if (facts.has("login_stats")) lines.push(LOGINS[platform]);
  if (facts.has("firewall")) lines.push(FIREWALL[platform]);
  // Slow or able to hang, so they come last and everything before is kept.
  if (facts.has("gpu_hardware")) lines.push(DISPLAYS[platform]);
  if (parts.has("gpu") && platform === "freebsd")
    lines.push(nvidiaScript(options.nvidia));
  lines.push(BSD_DF);
  mounts.forEach((path, i) => {
    lines.push(`mark DF:${i}; pdf ${shellQuote(path)}`);
  });
  if (options.disks && platform === "freebsd")
    lines.push("mark GEOM; $T geom disk list 2>/dev/null");
  if (options.performance) lines.push(options.performance);
  if (facts.has("updates")) lines.push(UPDATES[platform]);
  lines.push("mark END");
  return lines.join("\n");
}
