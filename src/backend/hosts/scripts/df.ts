/** File systems on this machine's own disks and memory, which always answer. */
const LOCAL_TYPES =
  "ext[234]|xfs|btrfs|zfs|f2fs|jfs|reiserfs|ufs|vfat|exfat|ntfs3?|fuseblk|overlay|tmpfs|devtmpfs|simfs";

/**
 * df that a dead network share can't take down, for Linux and BusyBox. When a
 * run times out, or one is still stuck from before, only the local disks are
 * read, so nothing piles up on the host.
 *
 * `sdf <flags>` reads every disk and `pdf <flags> <path>` reads one path.
 */
export const SAFE_DF = `T=; timeout 5 true >/dev/null 2>&1 && T="timeout 10"
DH=; grep -qs '^[0-9]* (df) D' /proc/[0-9]*/stat && DH=1
ldf(){ a=$1; ( set -f; IFS='
'; set -- $(awk '$3~/^(${LOCAL_TYPES})$/&&($1!~/^\\//||!S[$1]++){gsub(/\\\\040/," ",$2);print $2}' /proc/mounts 2>/dev/null); IFS=' '; [ $# = 0 ] || $T df "$a" -- "$@" 2>/dev/null ); }
sdf(){ [ -n "$DH" ] || { O=$($T df "$1" 2>/dev/null); case $? in 124|137|143) DH=1 ;; *) printf '%s\\n' "$O"; return ;; esac; }; ldf "$1"; }
pdf(){ [ -n "$DH" ] || { O=$($T df "$1" -- "$2" 2>/dev/null); case $? in 124|137|143) DH=1 ;; *) printf '%s\\n' "$O" ;; esac; }; }`;
