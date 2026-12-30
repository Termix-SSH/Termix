/**
 * One stats sample as one POSIX sh script. Each part prints `@@NAME` sections
 * and can be left out, so a poll only reads what something shows. Works in
 * dash and BusyBox, and with any awk.
 */
import { capLines } from "../../utils/cap-lines.js";
import { SAFE_DF } from "./df.js";
import { shellQuote } from "./text.js";

/** Read on every poll when wanted. The basics always run. */
export type SamplePart =
  "cpu" | "disk" | "processes" | "temperature" | "gpu" | "inodes";
/** Change rarely, so they are read now and then. */
export type SampleFact =
  | "cores"
  | "cpu_hardware"
  | "disk_hardware"
  | "network_hardware"
  | "gpu_hardware"
  | "login_stats"
  | "ports"
  | "firewall"
  | "updates";

export interface SampleOptions {
  parts: ReadonlySet<SamplePart>;
  facts: ReadonlySet<SampleFact>;
  /** Extra paths to read disk use for. */
  mounts?: string[];
  /** The GPU queries, which belong to the GPU collector. */
  gpuScript?: string;
}

/** QNAP QuTS hero puts arcstats under /proc/lpl or /proc/sys instead of /proc/spl. */
const ARC_FILES = [
  "/proc/spl/kstat/zfs/arcstats",
  "/proc/lpl/kstat/zfs/arcstats",
  "/proc/sys/kstat/zfs/misc/arcstats",
];

/** One awk reads every /proc file, so the basics cost one process. */
function procScript(parts: ReadonlySet<SamplePart>): string {
  const files = [
    'p("STAT","/proc/stat","^cpu")',
    'p("LOAD","/proc/loadavg")',
    'p("MEM","/proc/meminfo")',
    'p("UPTIME","/proc/uptime")',
    'p("NETDEV","/proc/net/dev")',
    'p("HOSTNAME","/proc/sys/kernel/hostname")',
    'p("KERNEL","/proc/sys/kernel/osrelease")',
    'p("OSNAME","/etc/os-release","^PRETTY_NAME=")',
    `x=${ARC_FILES.map((file) => `p("ARC","${file}")`).join("||")}`,
  ];
  if (parts.has("cpu")) {
    // The first CPU is enough, and stopping there is quick with many cores.
    files.push(
      'print "@@CPU";f="/proc/cpuinfo";while((getline l<f)>0&&l!="")if(l~/^(model name|cpu MHz|Processor)/)print l;close(f)',
      'p("HANDLES","/proc/sys/fs/file-nr")',
    );
  }
  if (parts.has("disk")) files.push('p("DISKSTATS","/proc/diskstats")');
  return `awk 'function p(n,f,m, k){k=0;while((getline l<f)>0)if(m==""||l~m){if(!k++)print "@@" n;print l}close(f);return k}BEGIN{${files.join(";")}}'`;
}

/**
 * Counts, and the ten processes with the most CPU since they started, worked
 * out like ps does. Rows are pid, CPU, memory, user and name.
 */
const PROCESS_AWK = `function rd(f, l){l="";getline l<f;close(f);return l}
BEGIN{split(rd("/proc/uptime"),u," ");up=int(u[1]);split(rd("/proc/meminfo"),y," ");
for(i=1;i<ARGC;i++){s=rd(ARGV[i]);a=index(s,"(");if(!a||!match(s,/\\)[^)]*$/))continue
split(substr(s,RSTART+2),x," ");n++;t+=x[18];if(x[1]=="R")r++
if(!top)continue
e=up-int(x[20]/hz);c=e>0?int((x[12]+x[13])*1000/hz/e):0
if(k<10)k++;else if(c<=C[k])continue
for(j=k;j>1&&C[j-1]<c;j--){C[j]=C[j-1];P[j]=P[j-1];M[j]=M[j-1];N[j]=N[j-1]}
C[j]=c;P[j]=substr(s,1,a-2);M[j]=y[2]>0?int(x[22]*(pg/1024)*1000/y[2]):0;N[j]=substr(s,a+1,RSTART-a-1)}
print "@@COUNTS";print n+0,t+0,r+0
if(!top)exit
f="/etc/passwd";while((getline l<f)>0){split(l,w,":");if(!(w[3] in W))W[w[3]]=w[1]}
print "@@TOP"
for(j=1;j<=k;j++){v="";f="/proc/" P[j] "/status";while((getline l<f)>0)if(l~/^Uid:/){split(l,w," ");v=w[3]}close(f)
printf "%s\\t%d.%d\\t%d.%d\\t%s\\t%s\\n",P[j],int(C[j]/10),C[j]%10,int(M[j]/10),M[j]%10,(v in W)?W[v]:"#" v,N[j]}}`;

function processScript(top: boolean): string {
  const count = `awk -v top=${top ? 1 : 0} -v hz="$(getconf CLK_TCK 2>/dev/null || echo 100)" -v pg="$(getconf PAGESIZE 2>/dev/null || echo 4096)" '${PROCESS_AWK}' /proc/[0-9]*/stat 2>/dev/null`;
  if (!top) return count;
  // A command line can hold a line break, so no line of one may look like a
  // section. The names of users from LDAP and such come from getent.
  return `if [ -r /proc/self/stat ]; then
O=$(${count}); printf '%s\\n' "$O"
set -- $(printf '%s\\n' "$O" | awk -F '\\t' 'NF>4{print "/proc/" $1 "/cmdline"}')
mark ARGS; [ $# = 0 ] || tail -n +1 "$@" /dev/null 2>/dev/null | tr '\\000' ' ' | sed 's/^@@/ @@/'
set -- $(printf '%s\\n' "$O" | awk -F '\\t' 'NF>4&&$4~/^#[0-9]/{print substr($4,2)}')
[ $# = 0 ] || { mark USERS; getent passwd "$@" 2>/dev/null; }
else mark PS; { ps aux --sort=-%cpu 2>/dev/null || ps aux 2>/dev/null; } | sed 's/^@@/ @@/'
fi`;
}

const TEMPERATURE = `mark THERMAL
for z in /sys/class/thermal/thermal_zone*; do
v=; l=\${z##*/}; { read -r v <"$z/temp"; } 2>/dev/null; [ -n "$v" ] || continue
{ read -r l <"$z/type"; } 2>/dev/null; printf '%s\\t%s\\n' "$l" "$v"; H=1
done
[ -n "$H" ] || { mark SENSORS; $T sensors 2>/dev/null; }`;

const NETWORK = `mark ADDRS; ip -o addr show 2>/dev/null | awk '$2!~/^lo/{print $2,$4}'
mark STATES
for d in /sys/class/net/*; do
s=; i=; { read -r s <"$d/operstate"; read -r i <"$d/ifindex"; } 2>/dev/null
[ -n "$i" ] && printf '%s %s %s\\n' "$i" "\${d##*/}" "$s"
done`;

const FACTS: Record<
  Exclude<SampleFact, "firewall" | "updates" | "login_stats" | "gpu_hardware">,
  string
> = {
  cores: `mark CORES; nproc 2>/dev/null || grep -c ^processor /proc/cpuinfo 2>/dev/null`,
  cpu_hardware: `mark LSCPU; lscpu -J -B 2>/dev/null
mark FREQ; { read -r v </sys/devices/system/cpu/cpu0/cpufreq/base_frequency && echo "$v"; } 2>/dev/null`,
  disk_hardware: `mark BLOCK; lsblk -b -J -o NAME,TYPE,SIZE,MODEL,ROTA,TRAN 2>/dev/null`,
  network_hardware: `mark DNS; resolvectl dns --no-pager 2>/dev/null
mark ADDR; ip -j addr show 2>/dev/null
mark LINKS
for d in /sys/class/net/*; do [ -e "$d/type" ] || continue
printf '%s|' "\${d##*/}"
for f in speed duplex type address; do v=; { read -r v <"$d/$f"; } 2>/dev/null; printf '%s|' "$v"; done
v=; [ -e "$d/device/driver" ] && v=$(readlink -f "$d/device/driver" 2>/dev/null); printf '%s\\n' "\${v##*/}"
done`,
  ports: `O=$(ss -tulnp 2>/dev/null)
case "$O" in *Local*) mark SS ;; *) O=$(netstat -tulnp 2>/dev/null); mark NETSTAT ;; esac
printf '%s\\n' "$O"`,
};

// Times come out in UTC. Log lines carry the host's own time, so its offset
// goes along.
// Debian 13 comes without last, which is not the same as nobody signing in.
const LOGINS = `command -v last >/dev/null 2>&1 || mark NOLAST
mark LAST; last -n 20 -F -w 2>/dev/null | grep -v reboot | grep -v wtmp | head -n 20
mark ZONE; (unset TZ; date +%z)
F=/var/log/auth.log; [ -r "$F" ] || F=/var/log/secure
mark FAILED; grep 'Failed password' "$F" 2>/dev/null | tail -n 10`;

/**
 * Reads the firewall tools in the order the parser asks for them and stops
 * where it stops. Exits 1 when a tool could not be read, which mostly means
 * it needs root.
 */
const FIREWALL = `PATH=/usr/sbin:/usr/bin:/sbin:/bin; LC_ALL=C; export PATH LC_ALL; exec 3>&1
at(){ p=$(command -v "$1" 2>/dev/null); case $p in /*) return 0 ;; esac; return 1; }
say(){ printf '\\n@@FW%s%s\\n' "$R" "$1"; }
if at firewall-cmd; then o=$("$p" --state 2>/dev/null); c=$?; say :firewall-cmd; printf '%s\\n' "$o"; say E:firewall-cmd; echo $c
case $c in 0) exit 0 ;; 252) ;; *) exit 1 ;; esac; fi
if at ufw; then o=$("$p" status verbose 2>/dev/null); c=$?; say :ufw; printf '%s\\n' "$o"; say E:ufw; echo $c
[ $c = 0 ] || exit 1; case $o in *"Status: active"*) exit 0 ;; esac; fi
for n in iptables-save ip6tables-save nft; do at $n || continue
a=; [ $n = nft ] && a="list ruleset"
say :$n; e=$({ "$p" $a >&3; } 2>&1); c=$?; say E:$n; printf '%s\\n%s\\n' "$c" "$e"
[ $c = 0 ] || exit 1
done`;

// Never try sudo without the saved password: every failed try is logged and
// mailed to the admin.
const FIREWALL_FACT = `R=; FW=${shellQuote(FIREWALL)}
(eval "$FW") || { [ -n "$TERMIX_PW" ] && [ "$(id -u)" != 0 ] && printf '%s\\n' "$TERMIX_PW" | sudo -k -S -p '' sh -c "R=R;$FW" 2>/dev/null; }`;

/**
 * Reads what the host already knows about updates. Never refreshes a package
 * list and never installs anything.
 */
const UPDATES = `has(){ command -v "$1" >/dev/null 2>&1; }
count(){ printf '%s\\n' "$O" | grep -c "$@"; }
W="nice -n 19"; [ -n "$T" ] && W="nice -n 19 timeout 15"
K=; { read -r K </proc/sys/kernel/osrelease; } 2>/dev/null
mark UPDATES
[ -e /run/reboot-required ] || [ -e /var/run/reboot-required ] && echo flag=1
for d in /lib/modules/*/modules.dep; do [ -e "$d" ] && { d=\${d%/*}; echo "kernel=\${d##*/}"; }; done
if has needs-restarting; then $W needs-restarting -r >/dev/null 2>&1; echo "restarting=$?"
elif has needrestart && [ "$(id -u)" = 0 ]; then $W needrestart -b -k -r l 2>/dev/null | sed -n 's/^NEEDRESTART-KSTA: */ksta=/p'; fi
dn='s/^\\(Obsoleting\\|Security:\\).*/@/;/^@/,$d;/^[^ ]*\\.[^ ]*  *[^ ]*  *[^ ]* *$/!d'
if has apt-get; then set -- /var/lib/apt/lists/*Packages*
if [ -e "$1" ]; then O=$($W apt list --upgradable 2>/dev/null) && { echo "pending=$(count 'upgradable from')"; echo "security=$(count -e '-security.*upgradable from')"; }; fi
elif has dnf || has yum; then Y=dnf; has dnf || Y=yum
O=$($W $Y -q -C check-update 2>/dev/null); c=$?
case $c in 0|100) O=$(printf '%s\\n' "$O" | sed "$dn"); echo "pending=$(count .)"
O=$($W $Y -q -C --security check-update 2>/dev/null); c=$?
case $c in 0|100) O=$(printf '%s\\n' "$O" | sed "$dn"); echo "security=$(count .)" ;; esac ;; esac
elif has apk; then set -- /var/cache/apk/APKINDEX* /etc/apk/cache/APKINDEX*
if [ -e "$1" ] || [ -e "$2" ]; then O=$($W apk --no-network version -l '<' 2>/dev/null) && echo "pending=$(count ' < ')"; fi
elif has pacman; then set -- /var/lib/pacman/sync/*.db
if [ -e "$1" ]; then O=$($W pacman -Qu 2>/dev/null); echo "pending=$(count -e ' -> [^ ]*$')"; fi
elif has zypper; then O=$($W zypper --no-refresh -q list-updates 2>/dev/null) && echo "pending=$(count '^v ')"
fi`;

/** Builds the script. Send it with `posixScript()`. */
export function buildSampleScript(options: SampleOptions): string {
  const { parts, facts } = options;
  const mounts = options.mounts ?? [];
  const lines = [
    `mark(){ printf '\\n@@%s\\n' "$1"; }`,
    `U=; { read -r U </proc/sys/kernel/ostype; } 2>/dev/null; [ -n "$U" ] || U=$(uname -s 2>/dev/null)`,
    `mark OS; printf '%s\\n' "$U"`,
    // macOS and FreeBSD have their own script.
    `case "$U" in Darwin|FreeBSD) exit 0 ;; esac`,
    // Also sets T, the time limit; an old BusyBox timeout takes other arguments.
    SAFE_DF,
    procScript(parts),
    `[ "$U" = Linux ] || { mark HOSTNAME; hostname; mark KERNEL; uname -r; }`,
    NETWORK,
  ];
  if (parts.has("processes")) lines.push(processScript(true));
  else if (parts.has("cpu")) lines.push(processScript(false));
  if (parts.has("temperature")) lines.push(TEMPERATURE);
  for (const fact of [
    "cores",
    "cpu_hardware",
    "disk_hardware",
    "network_hardware",
    "ports",
  ] as const) {
    if (facts.has(fact)) lines.push(FACTS[fact]);
  }
  if (facts.has("login_stats")) lines.push(LOGINS);
  if (facts.has("firewall")) lines.push(FIREWALL_FACT);
  // These can hang on a dead share or a stuck driver, so they come last and
  // everything before them is kept.
  if (parts.has("gpu") && options.gpuScript) lines.push(options.gpuScript);
  lines.push("mark DF; sdf -TkP");
  if (parts.has("inodes")) lines.push("mark DFI; sdf -iP");
  mounts.forEach((path, i) => {
    lines.push(`mark DF:${i}; pdf -TkP ${shellQuote(path)}`);
    if (parts.has("inodes"))
      lines.push(`mark DFI:${i}; pdf -iP ${shellQuote(path)}`);
  });
  if (facts.has("updates")) lines.push(UPDATES);
  lines.push("mark END");
  return lines.join("\n");
}

/** Splits script output into its `@@NAME` sections. The first of a name wins. */
export function sampleSections(output: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const part of capLines(output)
    .split(/(?:^|\n)@@/)
    .slice(1)) {
    const end = part.indexOf("\n");
    const name = (end < 0 ? part : part.slice(0, end)).trim();
    if (!name || Object.hasOwn(result, name)) continue;
    result[name] = end < 0 ? "" : part.slice(end + 1).trim();
  }
  return result;
}
