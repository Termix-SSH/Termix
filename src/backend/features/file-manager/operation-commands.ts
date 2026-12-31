import {
  isWindowsSftpPath,
  sftpPathToLocalPath,
} from "../shared/sftp-paths.js";
import { powerShellQuote, shellQuote } from "../../../types/shell-quote.js";
import { trimEnd } from "./trim.js";
import { powerShellCommand } from "../../hosts/commands.js";

interface DeleteCommand {
  command: string;
  commandWithSuccess: string;
}

/**
 * Copies or moves $1 to $2. What is at $2 stays until the new one is complete:
 * everything is copied to a private name beside it first, and renamed over.
 * $3 is copy or move, $4 is 1 when $2 may be replaced.
 */
const TRANSFER_SCRIPT = `
export LC_ALL=C
trap "" HUP PIPE
s=$1 t=$2 op=$3 over=$4
no() { echo "$1" >&2; exit 1; }
there() { [ -e "$1" ] || [ -L "$1" ]; }
folder() { [ -d "$1" ] && [ ! -L "$1" ]; }
p=\${t%/*}; [ -n "$p" ] || p=/
there "$s" || no "The source is gone"
if there "$t"; then
  [ "$over" = 1 ] || no "Destination already exists; choose Overwrite or Keep both"
  if [ -L "$t" ] || [ "$s" -ef "$t" ] || { [ -d "$s" ] && [ ! -d "$t" ]; } || { [ ! -d "$s" ] && [ -d "$t" ]; } || { [ $op = move ] && [ -d "$t" ]; }; then
    no "Cannot overwrite this item type, a link, the source itself, or an existing move directory; choose Keep both"
  fi
fi
if folder "$s"; then
  sd=$(cd -P -- "$s" && pwd -P) && td=$(cd -P -- "$p" && pwd -P) || no "Cannot resolve the source or destination folder"
  case "$td/" in "$sd"/*) no "Cannot copy or move a folder into itself";; esac
  if [ -d "$t" ]; then
    tt=$(cd -P -- "$t" && pwd -P) || exit 1
    case "$sd/" in "$tt"/*) no "Cannot copy a folder onto a folder that contains it";; esac
  fi
fi
# BSD has no -T. There only the check above keeps things out of a folder.
T=; if mv --help 2>&1 | grep -q -e -T; then T=T; fi
tmp=$p/.termix-copy-$$
there "$tmp" && no "Temporary copy path already exists"
fail() { rm -rf -- "$tmp"; no "$1"; }
merge() {
  for e in "$1"/* "$1"/.[!.]* "$1"/..?*; do
    there "$e" || continue
    n=$2/\${e##*/}
    if folder "$e" && folder "$n"; then merge "$e" "$n" || return 1; continue; fi
    if folder "$n" || { folder "$e" && there "$n"; }; then echo "$n: a folder and a file share this name" >&2; return 1; fi
    [ -n "$T" ] || [ ! -L "$n" ] || rm -f -- "$n"
    mv -f$T -- "$e" "$n" || return 1
  done
}
publish() {
  if folder "$t"; then merge "$tmp" "$t" && rm -rf -- "$tmp"
  elif [ "$over" = 1 ]; then mv -f$T -- "$tmp" "$t"
  else mv -n$T -- "$tmp" "$t"; fi && ! there "$tmp" || fail "Destination already exists or the copy failed"
}
contents() {
  if folder "$1"; then ( cd -- "$1" && { find . -type f -exec wc -c {} + | grep -v " total$"; find . ! -type f; } | sort | cksum )
  elif [ -L "$1" ]; then ls -ld -- "$1" | sed "s/.* -> //"
  else wc -c < "$1"; fi
}
device() { stat -c %d -- "$1" 2>/dev/null || stat -f %d -- "$1" 2>/dev/null; }
if [ $op = copy ]; then
  cp -R$T -- "$s" "$tmp" || fail "The copy failed"
  publish
  echo COPY_SUCCESS
  exit
fi
from=$(device "$s"); to=$(device "$p")
if [ -n "$from" ] && [ "$from" = "$to" ]; then
  if [ "$over" = 1 ]; then mv -f$T -- "$s" "$t"; else mv -n$T -- "$s" "$t"; fi && ! there "$s" || no "The move failed"
else
  # Some disks can not keep owners.
  cp -a$T -- "$s" "$tmp" 2>/dev/null || { rm -rf -- "$tmp"; cp -R$T -- "$s" "$tmp"; } || fail "The copy failed, nothing was moved"
  [ "$(contents "$s")" = "$(contents "$tmp")" ] || fail "The source changed during the move, nothing was moved"
  publish
  rm -rf -- "$s" || no "Everything was copied, but the source could not be removed"
fi
echo SUCCESS`;

/** Prints COPY_SUCCESS or SUCCESS at the end when it worked. */
export function buildTransferCommand(
  operation: "copy" | "move",
  sourcePath: string,
  targetPath: string,
  overwrite: boolean,
): string {
  // With a slash at the end a link would be followed.
  const source = trimEnd(sourcePath);
  const target = trimEnd(targetPath);
  if (!source || !target) return "echo 'Not a file or folder' >&2; exit 1";
  const args = [source, target, operation, overwrite ? "1" : "0"];
  return `sh -c ${shellQuote(TRANSFER_SCRIPT)} sh ${args.map(shellQuote).join(" ")}`;
}

export function buildDeleteCommand(
  itemPath: string,
  isDirectory: boolean,
): DeleteCommand {
  if (isWindowsSftpPath(itemPath)) {
    const path = powerShellQuote(sftpPathToLocalPath(itemPath));
    const remove = `Remove-Item -LiteralPath ${path}${isDirectory ? " -Recurse" : ""} -Force -ErrorAction Stop`;
    // Sent encoded, so neither cmd.exe nor PowerShell reads the name as code.
    const script = (done: string) =>
      powerShellCommand(
        `$ProgressPreference = 'SilentlyContinue'
try { ${remove}${done} } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`,
      );
    return {
      command: script(""),
      commandWithSuccess: script("; Write-Output 'SUCCESS'"),
    };
  }

  const path = shellQuote(itemPath);
  const command = isDirectory ? `rm -rf -- ${path}` : `rm -f -- ${path}`;

  return {
    command,
    commandWithSuccess: `${command} && echo "SUCCESS"`,
  };
}
