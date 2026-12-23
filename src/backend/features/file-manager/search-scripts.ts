/**
 * The scripts behind searching a folder and everything in it. They have to run
 * with GNU, BusyBox, FreeBSD and macOS tools, so they only use what all four
 * understand, and report every record NUL separated because a name can hold
 * spaces and newlines.
 */
import { shellQuote } from "../../../types/shell-quote.js";

export const MAX_MATCHES_PER_FILE = 50;
export const MAX_LINE_BYTES = 500;
export const DONE_RECORD = "END";

export type SearchMode = "names" | "contents";

/**
 * Stops a process and everything it started. Stopping it first keeps it from
 * starting more while its children are listed.
 */
const KILL_TREE = `termix_children() {
  if [ -r /proc/1/stat ]; then
    cat /proc/[0-9]*/stat 2>/dev/null | awk -v p="$1" '{ id = $1; sub(/^.*\\) /, ""); if ($2 == p) print id }'
  else
    ps -A -o pid= -o ppid= 2>/dev/null | awk -v p="$1" '$2 == p { print $1 }'
  fi
}
termix_kill() {
  kill -STOP "$1" 2>/dev/null || return 0
  for termix_child in $(termix_children "$1"); do termix_kill "$termix_child"; done
  kill -KILL "$1" 2>/dev/null
}`;

/**
 * Runs `work` in the background and ends it, with its children, as soon as
 * stdin closes. Under sudo the whole thing runs as root, so that it can also
 * stop what it started.
 */
export function stoppableScript(work: string): string {
  const inner = `export LC_ALL=C
PATH="$PATH:/usr/sbin:/sbin"
${KILL_TREE}
termix_work() {
${work}
}
termix_work </dev/null &
TERMIX_P=$!
cat >/dev/null
termix_kill "$TERMIX_P" 2>/dev/null`;
  return `if [ -n "$TERMIX_PW" ] && [ "$(id -u)" != 0 ]; then
  if ! printf '%s\\n' "$TERMIX_PW" | sudo -k -S -p '' true 2>/dev/null; then
    printf 'SUDO\\0\\n'
    exit 1
  fi
  { printf '%s\\n' "$TERMIX_PW"; cat; } | sudo -k -S -p '' sh -c ${shellQuote(inner)}
  exit
fi
unset TERMIX_PW
${inner}`;
}

/** Glob characters in a name pattern are meant literally. */
export function escapeGlob(value: string): string {
  return value.replace(/[\\*?[\]]/g, "\\$&");
}

const PRUNE = `\\( -path /proc -o -path /sys \\) -prune -o`;

export function nameSearchWork(root: string, query: string): string {
  const pattern = shellQuote(`*${escapeGlob(query)}*`);
  return `find ${shellQuote(root)} -xdev ${PRUNE} -iname ${pattern} \\( -type d -exec printf 'd\\0%s\\0' {} \\; -o -type l -exec printf 'l\\0%s\\0' {} \\; -o -exec printf 'f\\0%s\\0' {} \\; \\)
printf '${DONE_RECORD}\\0'`;
}

/** Prints the matching lines of one file. */
function matchFile(query: string): string {
  return `TERMIX_Q=${shellQuote(query)}
# A NUL near the start means binary, as git sees it. Not every grep can tell.
termix_one() {
  [ "$(($(head -c 8192 "$1" 2>/dev/null | tr -dc '\\000' | wc -c)))" -eq 0 ] || return 0
  grep -niF -m ${MAX_MATCHES_PER_FILE} -e "$TERMIX_Q" -- "$1" 2>/dev/null | cut -c1-${MAX_LINE_BYTES} |
    while IFS= read -r line; do printf 'm\\0%s\\0%s\\0' "$1" "$line"; done
}
`;
}

export function contentSearchWork(root: string, query: string): string {
  const one = `${matchFile(query)}termix_one "$1"`;
  const batch = `${matchFile(query)}grep -liF -e "$TERMIX_Q" -- "$@" 2>/dev/null |
  while IFS= read -r f; do termix_one "$f"; done`;
  // grep -l names files line by line, so a name with a newline goes alone.
  // Two runs of find: BusyBox drops files when two -exec share one.
  const newline = `-name ${shellQuote("*\n*")}`;
  const files = `find ${shellQuote(root)} -xdev ${PRUNE} -type f`;
  return `${files} ! ${newline} -exec sh -c ${shellQuote(batch)} termix {} +
${files} ${newline} -exec sh -c ${shellQuote(one)} termix {} \\;
printf '${DONE_RECORD}\\0'`;
}

const powerShellLiteral = (value: string) => `'${value.replace(/'/g, "''")}'`;

/**
 * The same records from a Windows host. It reads stdin in the background and
 * stops at the next file once that closes.
 */
export function windowsSearchScript(
  root: string,
  query: string,
  mode: SearchMode,
): string {
  const found =
    mode === "names"
      ? `if ($_.Name.IndexOf($q, 5) -ge 0) { if ($_.PSIsContainer) { R 'd' $_.FullName } else { R 'f' $_.FullName } }`
      : `if (-not $_.PSIsContainer) { $p = $_.FullName; $h = New-Object byte[] 8192
$s = [IO.File]::Open($p, 'Open', 'Read', 'ReadWrite'); if ($s) { $n = $s.Read($h, 0, 8192); $s.Close()
if ([Array]::IndexOf($h, [byte]0, 0, $n) -lt 0) { Select-String -LiteralPath $p -SimpleMatch -Pattern $q | Select-Object -First ${MAX_MATCHES_PER_FILE} | ForEach-Object { $l = [string]$_.LineNumber + ':' + $_.Line; if ($l.Length -gt ${MAX_LINE_BYTES}) { $l = $l.Substring(0, ${MAX_LINE_BYTES}) }; R 'm' $p $l } } } }`;
  return `$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$in = New-Object IO.StreamReader([Console]::OpenStandardInput())
$stop = $in.ReadToEndAsync()
$out = [Console]::OpenStandardOutput()
function R { $b = [Text.Encoding]::UTF8.GetBytes(($args -join [char]0) + [char]0); $out.Write($b, 0, $b.Length); $out.Flush() }
$q = ${powerShellLiteral(query)}
Get-ChildItem -LiteralPath ${powerShellLiteral(root)} -Recurse -Force | ForEach-Object {
if ($stop.IsCompleted) { exit }
${found}
}
R '${DONE_RECORD}'`;
}

export interface SearchRecord {
  kind: "file" | "directory" | "link" | "match";
  path: string;
  line?: number;
  text?: string;
}

const KINDS: Record<string, SearchRecord["kind"]> = {
  f: "file",
  d: "directory",
  l: "link",
  m: "match",
};

/** Reads the NUL separated records as they arrive, in any chunking. */
export class SearchRecords {
  private rest: Buffer = Buffer.alloc(0);
  private fields: string[] = [];
  done = false;
  sudoRefused = false;

  push(chunk: Buffer, onRecord: (record: SearchRecord) => void): void {
    let buffer = this.rest.length ? Buffer.concat([this.rest, chunk]) : chunk;
    let end = buffer.indexOf(0);
    while (end >= 0 && !this.done) {
      this.field(buffer.toString("utf8", 0, end), onRecord);
      buffer = buffer.subarray(end + 1);
      end = buffer.indexOf(0);
    }
    // A record that never ends is not from our script.
    this.rest = buffer.length > 64 * 1024 ? Buffer.alloc(0) : buffer;
  }

  private field(value: string, onRecord: (record: SearchRecord) => void) {
    if (this.fields.length === 0) {
      if (value === DONE_RECORD) this.done = true;
      else if (value === "SUDO") {
        this.sudoRefused = true;
        this.done = true;
      } else if (Object.hasOwn(KINDS, value)) this.fields.push(value);
      return;
    }
    this.fields.push(value);
    const kind = KINDS[this.fields[0]];
    if (this.fields.length < (kind === "match" ? 3 : 2)) return;
    const [, path, found] = this.fields;
    this.fields = [];
    if (kind !== "match") return onRecord({ kind, path });
    const colon = found.indexOf(":");
    const line = Number(found.slice(0, colon));
    if (colon > 0 && Number.isInteger(line)) {
      onRecord({
        kind,
        path,
        line,
        text: found.slice(colon + 1).replace(/\r$/, ""),
      });
    }
  }
}
