/**
 * Permissions and owner for a folder and everything in it. find never follows
 * links and stays on one file system, so nothing outside the folder changes.
 */
import { shellQuote } from "../../../types/shell-quote.js";

export type TreeItems = "files" | "folders" | "both";

export interface TreeChange {
  path: string;
  recursive: boolean;
  items: TreeItems;
  /** Three octal digits, like "755". */
  mode?: string;
  /** Give execute only to folders and to files that have it already. */
  smartExecute?: boolean;
  owner?: string;
  group?: string;
  /** The folder's name, typed to allow a system folder. */
  confirmName?: string;
}

const NAME = /^[A-Za-z0-9_.@\\][A-Za-z0-9_.@\\ -]{0,63}\$?$/;

export function treeProblem(change: Partial<TreeChange>): string | null {
  const { path, items, mode, owner, group, confirmName } = change;
  if (typeof path !== "string" || !path.startsWith("/") || path.includes("\0"))
    return "A full path is required";
  if (items !== "files" && items !== "folders" && items !== "both")
    return "Choose files, folders or both";
  if (mode !== undefined && !/^[0-7]{3}$/.test(String(mode)))
    return "Permissions are three digits, like 755";
  for (const value of [owner, group]) {
    if (value !== undefined && !(typeof value === "string" && NAME.test(value)))
      return "That is not a user or group name";
  }
  if (mode === undefined && owner === undefined && group === undefined)
    return "Nothing to change";
  if (confirmName !== undefined && typeof confirmName !== "string")
    return "The typed name is not text";
  return null;
}

/** The same mode with nobody allowed to run it. */
export function withoutExecute(mode: string): string {
  return [...mode].map((digit) => Number(digit) & 6).join("");
}

/** Whether anyone may run a file. Spelled out, as -perm /111 is not POSIX. */
const RUNNABLE = `\\( -perm -100 -o -perm -010 -o -perm -001 \\)`;

/**
 * Sets R to the real folder and stops unless it may be changed: "/", anything
 * directly under it, everything in /etc and the like, and the folders of /usr,
 * /var and /private need their name typed.
 */
function guard(path: string, confirmName: string): string {
  return `if [ -L ${shellQuote(path)} ]; then printf 'LINK\\n'; exit 0; fi
if [ -d ${shellQuote(path)} ]; then
  R=$(cd -P -- ${shellQuote(path)} 2>/dev/null && pwd -P && echo .) || { printf 'DENIED\\n'; exit 0; }
  R=\${R%??}
elif [ -e ${shellQuote(path)} ]; then R=${shellQuote(path)}
else printf 'MISSING\\n'; exit 0
fi
NAME=\${R##*/}
[ -n "$NAME" ] || NAME=/
SYSTEM=
case $R in
  /) SYSTEM=1 ;;
  /etc/*|/boot/*|/bin/*|/sbin/*|/lib/*|/lib64/*|/dev/*|/proc/*|/sys/*|/System/*|/private/etc/*) SYSTEM=1 ;;
  /*/*/*) ;;
  /usr/*|/var/*|/private/*) SYSTEM=1 ;;
  /*/*) ;;
  /*) SYSTEM=1 ;;
esac
if [ -n "$SYSTEM" ] && [ "$NAME" != ${shellQuote(confirmName)} ]; then
  printf 'SYSTEM %s\\n' "$R"
  exit 0
fi`;
}

/** Says why the change may not run, else "END". */
export function treeGuardWork(path: string, confirmName: string): string {
  return `${guard(path, confirmName)}
printf 'END\\n'`;
}

/** Prints "COUNT <folders> <files> <links>". */
export function treeCountWork(path: string): string {
  // One batch command: BusyBox find loses results with several of them.
  const batch = `d=0 l=0 f=0; for x; do if [ -L "$x" ]; then l=$((l+1)); elif [ -d "$x" ]; then d=$((d+1)); else f=$((f+1)); fi; done; echo "$d $f $l"`;
  return `if [ -L ${shellQuote(path)} ]; then printf 'LINK\\n'; exit 0; fi
find ${shellQuote(path)} -xdev -exec sh -c ${shellQuote(batch)} termix {} + |
  awk '{ d += $1; f += $2; l += $3 } END { printf "COUNT %d %d %d\\n", d, f, l }'`;
}

/**
 * Applies the change and prints "DONE <n>" after each batch and "ERR <text>"
 * for what failed, then "END".
 */
export function changeTreeWork(change: TreeChange): string {
  const { path, recursive, items, mode, owner, group } = change;
  const files = !recursive || items !== "folders";
  const folders = !recursive || items !== "files";
  const apply = (command: string, match: string, count: boolean) => {
    const batch = `${command} "$@" 2>&1 | sed 's/^/ERR /'${count ? `; echo "DONE $#"` : ""}`;
    // -depth: a folder is changed after what is in it has been listed.
    const where = recursive ? "-depth" : "-maxdepth 0";
    return `find "$R" -xdev ${where} ${match} -exec sh -c ${shellQuote(batch)} termix {} +`;
  };
  const steps: string[] = [];
  if (owner !== undefined || group !== undefined) {
    const spec = group === undefined ? owner! : `${owner ?? ""}:${group}`;
    const types = [
      ...(files ? ["-type f", "-type l"] : []),
      ...(folders ? ["-type d"] : []),
    ];
    const match = recursive ? `\\( ${types.join(" -o ")} \\)` : "";
    steps.push(apply(`chown -h -- ${shellQuote(spec)}`, match, !mode));
  }
  if (mode !== undefined) {
    const chmod = (value: string, match: string) =>
      apply(`chmod -- ${value}`, match, true);
    // Folders that are closed now are opened first, so find can get in.
    if (recursive && folders && (Number(mode[0]) & 5) === 5) {
      steps.push(
        `find "$R" -xdev -type d -exec chmod u+rx {} \\; 2>/dev/null`,
      );
    }
    if (!change.smartExecute) {
      const type = !recursive
        ? ""
        : items === "both"
          ? `\\( -type f -o -type d \\)`
          : items === "files"
            ? "-type f"
            : "-type d";
      steps.push(chmod(mode, type));
    } else {
      const single = recursive ? "" : "! -type d";
      // Files first, those nobody may run before the others, so none is
      // matched twice.
      if (files) {
        steps.push(
          chmod(
            withoutExecute(mode),
            `${recursive ? "-type f" : single} ! ${RUNNABLE}`,
          ),
          chmod(mode, `${recursive ? "-type f" : single} ${RUNNABLE}`),
        );
      }
      if (folders) steps.push(chmod(mode, "-type d"));
    }
  }
  return `${guard(path, change.confirmName ?? "")}
${steps.join("\n")}
printf 'END\\n'`;
}

export type ChangeLine =
  | { kind: "done"; count: number }
  | { kind: "error"; text: string }
  | { kind: "end" }
  | { kind: "link" | "denied" | "missing" | "sudo" }
  | { kind: "system"; path: string }
  | { kind: "count"; folders: number; files: number; links: number };

export function parseChangeLine(line: string): ChangeLine | null {
  if (line.startsWith("DONE "))
    return { kind: "done", count: Number(line.slice(5)) };
  if (line.startsWith("ERR ")) return { kind: "error", text: line.slice(4) };
  if (line.startsWith("SYSTEM "))
    return { kind: "system", path: line.slice(7) };
  const count = /^COUNT (\d+) (\d+) (\d+)$/.exec(line);
  if (count) {
    return {
      kind: "count",
      folders: Number(count[1]),
      files: Number(count[2]),
      links: Number(count[3]),
    };
  }
  if (line === "END") return { kind: "end" };
  if (line === "LINK") return { kind: "link" };
  if (line === "DENIED") return { kind: "denied" };
  if (line === "MISSING") return { kind: "missing" };
  if (line.startsWith("SUDO")) return { kind: "sudo" };
  return null;
}
