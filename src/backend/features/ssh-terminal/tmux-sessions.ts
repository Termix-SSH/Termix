import { shellQuote } from "../../../types/shell-quote.js";
import type { TmuxDetection, TmuxSessionsV1 } from "./services.js";
import type { TmuxShellHandle } from "./tmux-handle.js";
import { TMUX_PATH_LINE } from "./tmux-path.js";

/**
 * "windows" is a host without /bin/sh, like Windows OpenSSH with psmux under
 * cmd.exe or PowerShell. Commands there use double quotes, which both read.
 */
type TmuxShell = "posix" | "windows";

const WAIT_MS = 5000;
const WAIT_STEP_MS = 100;
const HISTORY_LINES = "50000";

// Read the same way by sh, cmd.exe and PowerShell, so left unquoted.
const PLAIN = /^[\w@+=:,./-]+$/;

function windowsQuote(text: string): string {
  // The two Windows shells share no way to escape these.
  if (/["$`\u2018-\u201F\p{Cc}]|%[^%]*%/u.test(text)) {
    throw new Error("This name can't be used in a Windows shell");
  }
  return `"${text}"`;
}

/** One tmux call that runs each argument list in turn. */
export function tmuxCommand(shell: TmuxShell, ...calls: string[][]): string {
  const quote = shell === "windows" ? windowsQuote : shellQuote;
  const parts = calls.map((args) =>
    args.map((arg) => (PLAIN.test(arg) ? arg : quote(arg))).join(" "),
  );
  if (shell === "windows") return `tmux -u ${parts.join(' ";" ')}`;
  const script = `${TMUX_PATH_LINE}; tmux -u ${parts.join(" \\; ")}`;
  return `/bin/sh -c ${shellQuote(script)}`;
}

async function run(
  handle: TmuxShellHandle,
  shell: TmuxShell,
  ...calls: string[][]
): Promise<string> {
  const result = await handle.exec(tmuxCommand(shell, ...calls));
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || "tmux did not run");
  }
  return result.stdout.replaceAll("\r\n", "\n").trim();
}

/** Which shell runs tmux on this connection, or null without tmux. */
async function findShell(handle: TmuxShellHandle): Promise<TmuxShell | null> {
  for (const shell of ["posix", "windows"] as const) {
    try {
      const version = await run(handle, shell, ["-V"]);
      // Git for Windows brings its own sh, which mangles psmux arguments.
      return /^psmux\s/im.test(version) ? "windows" : shell;
    } catch {
      // Try the next one.
    }
  }
  return null;
}

const LIST_FORMAT =
  "#{session_created} #{session_activity} #{session_windows} #{session_attached} #{session_name}";

function readSessions(output: string): TmuxDetection["sessions"] {
  return output.split("\n").flatMap((line) => {
    const row = /^(\d+) (\d*) (\d+) (\d+) (.+)$/.exec(line);
    if (!row) return [];
    return {
      name: row[5],
      created: Number(row[1]),
      lastActivity: Number(row[2]),
      windows: Number(row[3]),
      attachedClients: Number(row[4]),
    };
  });
}

// As tmux's own mouse keys, but the text stays selected after a drag or a
// double or triple click.
const COPY = "send-keys -X copy-pipe-no-clear";
const CLEAR = 'if-shell -F "#{selection_present}" "send-keys -X cancel"';
const IN_APP = '"#{||:#{pane_in_mode},#{mouse_any_flag}}" "send-keys -M"';
const PICKS = [
  ["DoubleClick1Pane", "select-word"],
  ["TripleClick1Pane", "select-line"],
];
const MOUSE_KEYS: string[][] = [
  ...["copy-mode", "copy-mode-vi"].flatMap((table) =>
    [
      ["MouseDragEnd1Pane", COPY],
      ["MouseDown1Pane", `select-pane ; ${CLEAR}`],
      ["MouseDown3Pane", `select-pane ; ${CLEAR}`],
      ...PICKS.map(([key, pick]) => [
        key,
        `select-pane ; send-keys -X ${pick} ; ${COPY}`,
      ]),
    ].map(([key, action]) => ["bind-key", "-T", table, key, action]),
  ),
  ...PICKS.map(([key, pick]) => [
    "bind-key",
    "-T",
    "root",
    key,
    `select-pane -t = ; if-shell -F ${IN_APP} "copy-mode ; send-keys -X ${pick} ; ${COPY}"`,
  ]),
];

async function waitFor(
  handle: TmuxShellHandle,
  shell: TmuxShell,
  name: string,
): Promise<boolean> {
  for (const end = Date.now() + WAIT_MS; Date.now() < end;) {
    try {
      await run(handle, shell, ["has-session", "-t", `=${name}`]);
      return true;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
    }
  }
  return false;
}

/** Lists, makes and attaches tmux sessions on a host, over its connection. */
export const tmuxSessions: TmuxSessionsV1 = {
  async detect(handle) {
    const shell = await findShell(handle);
    if (!shell) return { available: false, sessions: [] };
    // It fails while no tmux server runs, so there are no sessions then.
    const output = await run(handle, shell, [
      "list-sessions",
      "-F",
      LIST_FORMAT,
    ]).catch(() => "");
    return { available: true, sessions: readSessions(output) };
  },

  async attachOrCreate(handle, existing, newName) {
    const name = existing ?? newName;
    if (!name) return;
    const shell = (await findShell(handle)) ?? "posix";
    const options = [
      ["mouse", "on"],
      ["history-limit", HISTORY_LINES],
    ].map((option) => ["set-option", "-q", "-t", `=${name}:`, ...option]);
    const line = tmuxCommand(
      shell,
      ...(existing ? [] : [["new-session", "-d", "-s", name]]),
      ...options,
      ["attach-session", "-t", `=${name}`],
    );
    // PowerShell 5 has no &&, so that shell stays open after a detach.
    handle.write(shell === "windows" ? `${line}\r` : `${line} && exit\r`);
    // Over exec, since a typed line can hold only 1024 bytes on macOS.
    if (shell === "posix" && (await waitFor(handle, shell, name))) {
      await run(handle, shell, ...MOUSE_KEYS);
    }
  },

  async waitForSession(handle, name) {
    await waitFor(handle, (await findShell(handle)) ?? "posix", name);
    return name;
  },
};
