/**
 * Scripts that change a login on Linux and other Unix hosts, in plain sh.
 * They go in over stdin. Passwords only ever sit in shell variables and in
 * pipes from the shell's own printf, so no process list shows them.
 */
import { shellQuote } from "../../hosts/scripts/text.js";
import { NO_KEY, type KeyParts } from "./types.js";

/** Sets U, R (how to get root) and helpers. $TERMIX_PW is the sudo password. */
const HEAD = `
umask 077
# What chage and passwd say is read below, so it has to be in English.
LC_ALL=C; export LC_ALL
say() { printf '%s=%s\\n' "$1" "$2"; }
fail() { say fail "$1"; exit 1; }
case "$(command -v printf)" in */*) fail password-tool ;; esac
U=$(id -un)
R=
if [ "$(id -u)" = 0 ]; then R=root
elif command -v sudo >/dev/null 2>&1; then
  if sudo -n true 2>/dev/null; then R=sudo
  elif [ -n "$TERMIX_PW" ] && printf '%s\\n' "$TERMIX_PW" | sudo -k -S -p '' true 2>/dev/null; then R=password
  fi
fi
IN=
asroot() {
  case $R in
    root) printf '%s\\n' "$IN" | "$@" ;;
    sudo) printf '%s\\n' "$IN" | sudo -n "$@" ;;
    password) printf '%s\\n%s\\n' "$TERMIX_PW" "$IN" | sudo -k -S -p '' "$@" ;;
    *) return 1 ;;
  esac
}
`;

/** Works on one key file. Runs as the login, or as root where it has to. */
const ONE_FILE = `
umask 077
act=$1 f=$2 nt=$3 nb=$4 line=$5 ot=$6 ob=$7 home=$8 own=$9
fail() { echo "fail=$1"; exit 1; }
if [ -L "$f" ]; then f=$(readlink -f "$f") && [ -n "$f" ] || fail keys-write; fi
d=$(dirname "$f")
HIT='function hit(t, b,  i, n, w, s) {
  s = $0; sub(/\\r$/, "", s)
  if (t == "" || s ~ /^[ \\t]*#/) return 0
  n = split(s, w)
  for (i = 1; i < n; i++) if (w[i] == t && w[i + 1] == b) return !(i > 1 && w[1] ~ /cert-authority/)
  return 0
}'
has() { [ -f "$1" ] && awk -v t="$2" -v b="$3" "$HIT"' hit(t, b) { y = 1 } END { exit !y }' "$1"; }
lines() { awk 'END { print NR }' "$1"; }
label() { if command -v restorecon >/dev/null 2>&1; then restorecon "$1" >/dev/null 2>&1; fi; }
put() {
  mv -f "$t" "$f" 2>/dev/null || fail keys-write
  label "$f"
  sync 2>/dev/null
}
t="$d/.termix-keys.$$"
trap 'rm -f "$t"' EXIT
case $act in
check)
  if has "$f" "$nt" "$nb"; then echo new=1; fi
  if has "$f" "$ot" "$ob"; then echo old=1; fi
  ;;
add)
  if has "$f" "$nt" "$nb"; then exit 0; fi
  mine=
  case $f in "$home"/*) if [ "$(id -u)" = 0 ]; then mine=1; fi ;; esac
  if [ ! -d "$d" ]; then
    mkdir -p "$d" 2>/dev/null || fail keys-write
    chmod 700 "$d"
    if [ -n "$mine" ]; then chown "$own" "$d"; fi
    label "$d"
  fi
  if [ -f "$f" ]; then
    cp -p "$f" "$t" 2>/dev/null || fail keys-write
    pre=$(awk -v t="$ot" -v b="$ob" "$HIT"' hit(t, b) {
      p = substr($0, 1, index($0, b) - 1)
      sub(/[ \\t]+$/, "", p)
      print substr(p, 1, length(p) - length(t)) "."
      exit
    }' "$f")
    { cat "$f" && { [ ! -s "$f" ] || [ -z "$(tail -c 1 "$f")" ] || echo; } && printf '%s\\n' "\${pre%.}$line"; } > "$t" 2>/dev/null || fail keys-write
    [ "$(lines "$t")" -eq "$(($(lines "$f") + 1))" ] || fail keys-write
  else
    printf '%s\\n' "$line" > "$t" 2>/dev/null || fail keys-write
    case $f in
      "$home"/*) chmod 600 "$t"; if [ -n "$mine" ]; then chown "$own" "$t"; fi ;;
      *) chmod 644 "$t" ;;
    esac
  fi
  has "$t" "$nt" "$nb" || fail keys-write
  put
  ;;
drop)
  has "$f" "$ot" "$ob" || exit 0
  cp -p "$f" "$t" 2>/dev/null || fail keys-write
  awk -v t="$ot" -v b="$ob" "$HIT"' !hit(t, b)' "$f" > "$t" 2>/dev/null || fail keys-write
  gone=$(awk -v t="$ot" -v b="$ob" "$HIT"' hit(t, b) { n++ } END { print n + 0 }' "$f")
  [ "$(lines "$t")" -eq "$(($(lines "$f") - gone))" ] || fail keys-write
  put
  echo old=1
  ;;
esac
exit 0
`;

/**
 * Finds the files the SSH server reads this login's keys from. sshd -T knows
 * best but needs root. Without it the config is read as far as it is open.
 */
const KEY_FILES = `
set -f
set -- $SSH_CONNECTION
CONF=
SSHD=$(command -v sshd 2>/dev/null)
if [ -n "$R" ] && [ -n "$SSHD" ]; then
  CONF=$(asroot "$SSHD" -T -C "user=$U,host=$1,addr=$1,laddr=$3,lport=$4" 2>/dev/null)
fi
set +f
if [ -z "$CONF" ]; then
  CONF=$(for f in /etc/ssh/sshd_config.d/*.conf /etc/ssh/sshd_config; do
    [ -r "$f" ] && awk 'tolower($1) == "match" { exit } NF > 1 && $1 !~ /^#/ { $1 = tolower($1); print }' "$f"
  done | awk '!seen[$1]++')
fi
set -f
# OpenSSH 10 prints the names in mixed case, older ones in lower case.
conf() { printf '%s\\n' "$CONF" | awk -v k="$1" 'tolower($1) == k { $1 = ""; sub(/^ /, ""); print; exit }'; }
FILES=$(conf authorizedkeysfile)
KEYS_OFF=
case $FILES in
  none) KEYS_OFF=1; FILES= ;;
  "") if [ -z "$SSHD" ] && [ "$U" = root ] && [ -f /etc/dropbear/authorized_keys ]; then FILES=/etc/dropbear/authorized_keys
    else FILES=".ssh/authorized_keys .ssh/authorized_keys2"; fi ;;
esac
FILES=$(for f in $FILES; do
  f=$(printf '%s\\n' "$f" | awk -v h="$HOME" -v u="$U" -v i="$(id -u)" '{
    out = ""
    while ((p = index($0, "%")) > 0) {
      c = substr($0, p + 1, 1)
      out = out substr($0, 1, p - 1) (c == "h" ? h : c == "u" ? u : c == "U" ? i : c == "%" ? "%" : "%" c)
      $0 = substr($0, p + 2)
    }
    print out $0
  }')
  case $f in /*) printf '%s\\n' "$f" ;; *) printf '%s\\n' "$HOME/$f" ;; esac
done)
ours() {
  if [ -e "$1" ]; then [ -r "$1" ] && [ -w "$1" ] && [ -w "$(dirname "$1")" ]; return; fi
  p=$(dirname "$1")
  while [ ! -d "$p" ]; do p=$(dirname "$p"); done
  [ -w "$p" ] && [ -x "$p" ]
}
one() {
  a=$1; f=$2; shift 2
  if [ "$R" = root ] || ours "$f"; then sh -c "$ONE" sh "$a" "$f" "$@" "$HOME" "$(id -u):$(id -g)"
  elif [ -n "$R" ]; then IN=; asroot sh -c "$ONE" sh "$a" "$f" "$@" "$HOME" "$(id -u):$(id -g)"
  elif [ "$a" = check ] && [ -r "$f" ]; then sh -c "$ONE" sh "$a" "$f" "$@" "$HOME" "$(id -u):$(id -g)"
  else return 3
  fi
}
`;

function keyHead(fresh: KeyParts, old: KeyParts, line = ""): string {
  return `${HEAD}
ONE=${shellQuote(ONE_FILE)}
${KEY_FILES}
NT=${shellQuote(fresh.type)} NB=${shellQuote(fresh.body)} LINE=${shellQuote(line)}
OT=${shellQuote(old.type)} OB=${shellQuote(old.body)}
OLD_IFS=$IFS
IFS='
'
`;
}

/** Looks at everything a change needs and prints key=value lines. */
export function inspectScript(fresh: KeyParts, old: KeyParts): string {
  return `${keyHead(fresh, old)}
say os "$(uname -s)"
say user "$U"
say root "$R"
if [ -r /etc/passwd ] && awk -F: -v u="$U" '$1 == u { y = 1 } END { exit !y }' /etc/passwd; then say local 1; fi
if [ -n "$KEYS_OFF" ]; then say keysoff 1; fi
FIRST=
for f in $FILES; do
  if [ -z "$FIRST" ]; then
    FIRST=$f
    if [ -n "$R" ] || ours "$f"; then say writable 1; fi
  fi
  one check "$f" "$NT" "$NB" "" "$OT" "$OB" 2>/dev/null
done
IFS=$OLD_IFS
say passwords "$(conf passwordauthentication)"
say prompts "$(conf kbdinteractiveauthentication)"
say methods "$(conf authenticationmethods)"
set +f
if grep -Eqs '^[^#]*pam_(google_authenticator|duo|u2f|yubico|oath|radius|privacyidea)' /etc/pam.d/sshd; then say secondstep 1; fi
if grep -Eqs '^[^#]*pam_(faillock|tally2|tally)' /etc/pam.d/*; then say lockout 1; fi
case "$(ls -ld "$HOME" 2>/dev/null | cut -c1-10)" in ?????w*|????????w*) say openhome 1 ;; esac
if command -v chage >/dev/null 2>&1; then
  say mindays "$(chage -l "$U" 2>/dev/null | awk -F: '/^Minimum/ { gsub(/[^0-9]/, "", $2); print $2 }')"
fi
if [ -n "$R" ] && command -v chpasswd >/dev/null 2>&1; then say settool 1
elif command -v passwd >/dev/null 2>&1; then say settool 1; fi
say end 1
`;
}

/**
 * Adds the new key to the file that holds the old one, or to the first file
 * the server reads. Options in front of the old key are kept on the new one.
 */
export function addKeyScript(
  fresh: KeyParts,
  old: KeyParts,
  line: string,
): string {
  return `${keyHead(fresh, old, line)}
[ -z "$KEYS_OFF" ] || fail keys-off
TARGET=
FOUND=
for f in $FILES; do
  [ -n "$TARGET" ] || TARGET=$f
  case "$(one check "$f" "$NT" "$NB" "" "$OT" "$OB" 2>/dev/null)" in
    *new=1*) say had 1; say end 1; exit 0 ;;
    *old=1*) if [ -z "$FOUND" ]; then TARGET=$f; FOUND=1; fi ;;
  esac
done
[ -n "$TARGET" ] || fail keys-off
one add "$TARGET" "$NT" "$NB" "$LINE" "$OT" "$OB" 2>/dev/null
case $? in 0) say end 1 ;; 3) fail keys-write ;; *) exit 1 ;; esac
`;
}

/**
 * Takes out exactly one key, wherever the server reads it from. `keep` has
 * to be in one of the files, so a host is never left without its other key.
 */
export function dropKeyScript(gone: KeyParts, keep: KeyParts | null): string {
  return `${keyHead(keep ?? NO_KEY, gone)}
KEEP=${keep ? "1" : ""}
if [ -n "$KEEP" ]; then
  FOUND=
  for f in $FILES; do
    case "$(one check "$f" "$NT" "$NB" "" "" "" 2>/dev/null)" in *new=1*) FOUND=1 ;; esac
  done
  [ -n "$FOUND" ] || fail new-key-missing
fi
BAD=
for f in $FILES; do
  one drop "$f" "" "" "" "$OT" "$OB" 2>/dev/null
  case $? in 0) ;; 3) if [ -e "$f" ]; then BAD=1; fi ;; *) BAD=1 ;; esac
done
[ -z "$BAD" ] || fail keys-write
say end 1
`;
}

/**
 * Sets the login's own password. As root through chpasswd, which prints the
 * hash that was there so it can be put back. Otherwise through passwd, which
 * asks for the current password first.
 */
export function setPasswordScript(next: string, current: string): string {
  return `${HEAD}
NEW=${shellQuote(next)}
CUR=${shellQuote(current)}
why() {
  case $1 in
    *"wait longer"*|*"too recently"*|*"too soon"*) fail too-soon ;;
    *"BAD PASSWORD"*|*"Bad password"*|*"oo short"*|*"oo simple"*|*"oo similar"*|*"oo weak"*|*"eak password"*|*"already"*|*"pam_chauthtok"*|*"unchanged"*|*"history"*) fail policy ;;
    *) fail password-tool ;;
  esac
}
CH=$(command -v chpasswd 2>/dev/null)
if [ -n "$R" ] && [ -n "$CH" ]; then
  A=
  case "$(readlink -f "$CH" 2>/dev/null)" in *busybox*) A="-c sha512" ;; esac
  IN=
  say hash "$(asroot cat /etc/shadow 2>/dev/null | awk -F: -v u="$U" '$1 == u { print $2; exit }')"
  IN="$U:$NEW"
  OUT=$(asroot chpasswd $A 2>&1) || why "$OUT"
elif [ -n "$CUR" ]; then
  OUT=$(printf '%s\\n%s\\n%s\\n' "$CUR" "$NEW" "$NEW" | passwd 2>&1) || why "$OUT"
else
  fail no-root
fi
sync 2>/dev/null
say end 1
`;
}

/** Puts back the stored hash of a password, which no password rule refuses. */
export function restoreHashScript(hash: string): string {
  return `${HEAD}
[ -n "$R" ] || fail no-root
IN="$U:"${shellQuote(hash)}
asroot chpasswd -e >/dev/null 2>&1 || fail password-tool
sync 2>/dev/null
say end 1
`;
}
