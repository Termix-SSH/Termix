/**
 * The scripts that check for updates and install them on Linux and FreeBSD.
 * Plain sh, run as root. Nothing a person typed ever goes into one.
 */
import { errLine } from "../../../hosts/scripts/index.js";

/** What a script prints when it did its work, but something was off. */
export const WARN = "SCRIPT_WARN:";

const TOKEN_RE = /^[0-9a-f]{24}$/;

function checked(token: string): string {
  if (!TOKEN_RE.test(token)) throw new Error("Bad update token");
  return token;
}

/** Finds the package manager, in the order the metrics card uses. */
const MANAGER = `has(){ command -v "$1" >/dev/null 2>&1; }
M=
if [ "$(uname -s)" = FreeBSD ]; then pkg -N >/dev/null 2>&1 && M=pkg
elif has apt-get; then M=apt
elif has dnf; then M=dnf
elif has yum; then M=yum
elif has apk; then M=apk
elif has pacman; then M=pacman
elif has zypper; then M=zypper
fi
if [ -e /run/ostree-booted ] || [ -e /etc/openwrt_release ] || has transactional-update; then M=image; fi
R=; [ -r /etc/os-release ] && R=$(. /etc/os-release; echo "$ID")
export DEBIAN_FRONTEND=noninteractive APT_LISTCHANGES_FRONTEND=none UCF_FORCE_CONFFOLD=1`;

/**
 * Waits for another program to let go of the package manager and says which
 * one it is. zypper, apk and pkg can wait on their own.
 */
const wait = (seconds: number) => `named(){ n=
[ "$1" -gt 0 ] 2>/dev/null && n=$(cat "/proc/$1/comm" 2>/dev/null)
[ -n "$n" ] && echo "$n (process $1)" || echo "another program"; }
locked(){ for f; do i=$(ls -i "$f" 2>/dev/null | awk '{print $1}'); [ -n "$i" ] || continue
p=$(awk -v i=":$i" '$2!="->" && substr($6,length($6)-length(i)+1)==i {print $5; exit}' /proc/locks 2>/dev/null)
[ -n "$p" ] && { named "$p"; return 0; }; done; return 1; }
owned(){ for f; do p=; [ -r "$f" ] && read -r p <"$f"; [ -n "$p" ] && [ -d "/proc/$p" ] && { named "$p"; return 0; }; done; return 1; }
busy(){ case $M in
apt) locked /var/lib/dpkg/lock-frontend /var/lib/dpkg/lock /var/lib/apt/lists/lock /var/cache/apt/archives/lock ;;
dnf|yum) owned /var/cache/dnf/metadata_lock.pid /var/cache/dnf/download_lock.pid /var/lib/dnf/rpmdb_lock.pid /run/yum.pid || locked /var/lib/rpm/.rpm.lock /usr/lib/sysimage/rpm/.rpm.lock ;;
zypper) owned /run/zypp.pid ;;
pacman) [ -e /var/lib/pacman/db.lck ] && echo "another program, or a lock left at /var/lib/pacman/db.lck" ;;
*) return 1 ;;
esac; }
w=0
while h=$(busy); do
[ $w -ge ${seconds} ] && { echo "SCRIPT_ERR:The package manager is in use by $h. Try again when it is done"; exit 75; }
[ $((w % 30)) = 0 ] && echo "Waiting for $h"
sleep 5; w=$((w+5))
done`;

/**
 * apt has no switch for security updates only. Every source but the security
 * ones gets a priority below what is installed, so apt leaves the rest alone.
 * The host's own pins stay in place. Fails when a trial run would still touch
 * another update, which an unusual pin can cause.
 */
const APT_SECURITY = `aptsec(){ S=$(mktemp -d) && chmod 755 "$S" && mkdir "$S/none" || return 1
pin(){ printf 'Package: *\nPin: %s\nPin-Priority: %s\n\n' "$1" "$2"; }
{ pin 'release a=now' 100; pin 'release a=*-security' 500; pin 'release n=*-security' 500; pin 'release l=Debian-Security' 500; pin 'origin *' 50
for f in /etc/apt/preferences /etc/apt/preferences.d/*; do case "$f" in */preferences|*.pref) ;; */*.*) continue ;; esac
[ -f "$f" ] && { cat "$f"; printf '\n\n'; }; done; } >"$S/p"
O="-o Dir::Etc::Preferences=$S/p -o Dir::Etc::PreferencesParts=$S/none"
apt-get -q -s $O --with-new-pkgs upgrade >"$S/plan" 2>&1 || return 1
! grep -E '^Inst [^ ]+ \\[' "$S/plan" | grep -qvi security; }`;

/**
 * Refreshes the package lists and prints what an update would do. Each
 * manager's own output is parsed later, in `parseCheck`.
 */
export function checkScript(): string {
  return `mark(){ printf '\\n@@%s\\n' "$1"; }
${MANAGER}
mark MANAGER; echo "$M"
mark SYSTEM; echo "$R"
mark BOOT; cat /proc/sys/kernel/random/boot_id 2>/dev/null
[ -z "$M" ] || [ "$M" = image ] && { mark END; exit 0; }
mark WAIT
${wait(20)}
${APT_SECURITY}
done_(){ c=$?; mark CODE; echo "$c"; }
case $M in
apt)
mark REFRESH; apt-get -q update 2>&1 | grep -E '^(E:|W:|Err)'
mark ALL; apt-get -q -s --with-new-pkgs upgrade 2>&1; done_
aptsec && { mark SECURITY; cat "$S/plan"; }; [ -n "$S" ] && rm -rf "$S" ;;
dnf|yum)
[ $M = yum ] && yum -q clean expire-cache >/dev/null 2>&1
F=; [ $M = dnf ] && F=--refresh
mark ALL; A=$($M -q $F check-update 2>&1); c=$?; printf '%s\\n' "$A"; mark CODE; echo "$c"
case $c in 0|100) ;; *) mark END; exit 0 ;; esac
mark SECURITY; $M -q check-update --security 2>/dev/null
mark INSTALLED; printf '%s\\n' "$A" | awk '$1 ~ /[^.]\\.[a-z]/ {print $1}' | sort -u | xargs rpm -q --qf '%{NAME}.%{ARCH} %|EPOCH?{%{EPOCH}:}|%{VERSION}-%{RELEASE}\\n' 2>/dev/null ;;
zypper)
mark REFRESH; zypper -n -q refresh 2>&1
U=update; [ "$R" = opensuse-tumbleweed ] && U="dist-upgrade --no-allow-vendor-change"
mark ALL; zypper -n --no-refresh --xmlout $U --dry-run 2>&1; done_
[ "$U" = update ] && { mark SECURITY; zypper -n --no-refresh --xmlout patch --category security --dry-run 2>&1; } ;;
pacman)
D=$(mktemp -d) && chmod 755 "$D" && ln -s /var/lib/pacman/local "$D/local"
mark REFRESH; pacman -Sy --dbpath "$D" --logfile /dev/null 2>&1 | grep -i '^error'
mark ALL; pacman -Qu --dbpath "$D" 2>&1; mark CODE; echo 0; rm -rf "$D" ;;
apk)
mark REFRESH; apk --wait 20 update 2>&1 | grep -E '^(ERROR|WARNING)'
mark ALL; apk upgrade --simulate 2>&1; done_ ;;
pkg)
mark REFRESH; ASSUME_ALWAYS_YES=yes pkg update -q 2>&1
mark ALL; ASSUME_ALWAYS_YES=yes pkg upgrade -n 2>&1; mark CODE; echo 0 ;;
esac
mark END`;
}

/** What installs the updates. Runs detached, from `runner`. */
function installScript(securityOnly: boolean): string {
  const sec = securityOnly ? "1" : "";
  return `${MANAGER}
SEC=${sec}
${wait(300)}
${APT_SECURITY}
warn(){ echo "${WARN}$1"; }
O=
case $SEC$M in 1pacman|1apk|1pkg) ${errLine("The security updates can't be told apart from the others on this host")}; exit 1 ;; esac
case $M in
apt)
apt-get -q update 2>&1 | { b=; while IFS= read -r l; do printf '%s\\n' "$l"; case $l in Err:*|"W: Failed"*|E:*) b=1 ;; esac; done; [ -z "$b" ]; } || warn "Some package lists could not be refreshed"
[ -z "$SEC" ] || aptsec || { [ -n "$S" ] && rm -rf "$S"; ${errLine("The security updates can't be told apart from the others on this host")}; exit 1; }
apt-get -y -q -o Dpkg::Use-Pty=0 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold -o DPkg::Lock::Timeout=300 $O --with-new-pkgs upgrade
c=$?; [ -n "$SEC" ] && rm -rf "$S"; exit $c ;;
dnf) dnf -y --refresh upgrade \${SEC:+--security} ;;
yum) yum -q clean expire-cache; yum -y update \${SEC:+--security} ;;
zypper)
export ZYPP_LOCK_TIMEOUT=300
zypper -n refresh || warn "Some package lists could not be refreshed"
if [ -n "$SEC" ]; then set -- patch --category security
elif [ "$R" = opensuse-tumbleweed ]; then set -- dist-upgrade --no-allow-vendor-change
else set -- update; fi
zypper -n --no-refresh "$@"; c=$?
# 103: the package manager itself was updated and has to run again.
[ $c = 103 ] && { zypper -n --no-refresh "$@"; c=$?; }
case $c in 100|101|102|103) exit 0 ;; 106) warn "Some package sources were skipped"; exit 0 ;; 107) warn "Some packages could not finish their setup"; exit 0 ;; esac
exit $c ;;
pacman) pacman -Syu --noconfirm --noprogressbar ;;
apk) apk --wait 300 update || warn "Some package lists could not be refreshed"
apk --wait 300 --no-progress upgrade ;;
pkg) export ASSUME_ALWAYS_YES=yes LOCK_RETRIES=60 LOCK_WAIT=5
pkg update || warn "Some package lists could not be refreshed"
pkg upgrade -y ;;
*) ${errLine("No supported package manager was found")}; exit 1 ;;
esac`;
}

const FOLDER = "termix-update-";

/**
 * Starts the update away from this connection, so it goes on when the
 * connection or Termix stops. Its folder belongs to root. Only the log can be
 * read by the login user, so following it needs no password. Emptying the log
 * says it was read, and the folder goes.
 */
export function startScript(token: string, securityOnly: boolean): string {
  const id = checked(token);
  const end = `TERMIX_${id}`;
  return `has(){ command -v "$1" >/dev/null 2>&1; }
B=/run; [ -d "$B" ] || B=/var/run
D=$B/${FOLDER}${id}
umask 077
mkdir "$D" || { ${errLine("The folder for the update could not be made")}; exit 1; }
chmod 711 "$D"
: >"$D/log"; : >"$D/beat"; chmod 644 "$D/beat"; chown "\${SUDO_UID:-0}" "$D/log"
cat >"$D/body" <<'${end}'
${installScript(securityOnly)}
${end}
cat >"$D/run" <<'${end}'
D=$1
exec >>"$D/log" 2>&1 </dev/null
trap '' HUP
umask 022
cd /
( n=0; while [ -d "$D" ]; do n=$((n+1)); echo $n >"$D/beat"; sleep 10; done ) &
B=$!
sh "$D/body"; c=$?
echo $c >"$D/exit.new" && mv "$D/exit.new" "$D/exit"
n=0; while [ -s "$D/log" ] && [ $n -lt 8640 ]; do sleep 10; n=$((n+1)); done
kill $B 2>/dev/null
rm -rf "$D"
${end}
L=
if [ -d /run/systemd/system ] && systemd-run --scope --quiet true >/dev/null 2>&1 </dev/null; then L="systemd-run --scope --quiet --unit=${FOLDER}${id}"; fi
if has setsid; then L="setsid $L"; elif [ -x /usr/sbin/daemon ]; then L="/usr/sbin/daemon -f"; fi
nohup $L sh "$D/run" "$D" >/dev/null 2>&1 </dev/null &
n=0; while [ ! -s "$D/beat" ] && [ $n -lt 15 ]; do sleep 1; n=$((n+1)); done
[ -s "$D/beat" ] || { rm -rf "$D"; ${errLine("The update could not be started")}; exit 1; }
echo started`;
}

/** The most log one read brings back. */
const FOLLOW_BYTES = 256 * 1024;

const findFolder = (token: string) =>
  `D=/run/${FOLDER}${checked(token)}; [ -d "$D" ] || D=/var$D`;

/** Reads the log from a byte on, as the login user. */
export function followScript(token: string, offset: number): string {
  const from = Math.max(0, Math.trunc(offset));
  return `${findFolder(token)}
[ -d "$D" ] || { echo '@@GONE'; echo 1; exit 0; }
echo '@@BEAT'; cat "$D/beat"
# Read before the log, so the log is complete once there is a code.
echo '@@CODE'; cat "$D/exit" 2>/dev/null
s=$(wc -c <"$D/log"); s=$((s+0)); n=$((s-${from}))
[ $n -gt ${FOLLOW_BYTES} ] && n=${FOLLOW_BYTES}
echo '@@NEXT'; echo $((${from}+n))
echo '@@SIZE'; echo "$s"
echo '@@LOG'; [ $n -gt 0 ] && tail -c +${from + 1} "$D/log" | head -c $n
exit 0`;
}

/** Says the log was read, so the host can clean up. */
export function forgetScript(token: string): string {
  return `${findFolder(token)}
[ -d "$D" ] && : >"$D/log"
exit 0`;
}
