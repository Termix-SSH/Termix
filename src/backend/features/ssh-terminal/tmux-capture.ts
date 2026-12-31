import { TMUX_PATH_LINE } from "./tmux-path.js";
import { escapeSingleQuoted } from "../../../types/shell-quote.js";
/** Most text a pane history copy sends back. */
export const TMUX_CAPTURE_MAX_BYTES = 8 * 1024 * 1024;

/**
 * A script for `sh -s` that prints a tmux pane's whole history, joined where
 * tmux wrapped lines. With a session name it reads that session's active
 * pane; without one, the pane of the client that was used last, which is the
 * tmux the user typed into a moment ago. Prints nothing when there is none.
 */
export function tmuxCaptureScript(sessionName?: string | null): string {
  const name =
    sessionName && sessionName !== "(active)"
      ? `'=${escapeSingleQuoted(sessionName)}:'`
      : "";
  const pick = name
    ? `pane=${name}`
    : `pane=$(tmux list-clients -F '#{client_activity} #{pane_id}' 2>/dev/null | sort -rn | head -n 1 | cut -d' ' -f2)`;
  return [
    TMUX_PATH_LINE,
    "command -v tmux >/dev/null 2>&1 || exit 0",
    pick,
    '[ -n "$pane" ] || exit 0',
    `tmux capture-pane -p -J -S - -E - -t "$pane" 2>/dev/null | head -c ${TMUX_CAPTURE_MAX_BYTES}`,
    "",
  ].join("\n");
}

/** Drops trailing spaces on each line and the blank lines at the end. */
export function tidyCapture(text: string): string {
  const lines = text.split("\n").map((line) => line.trimEnd());
  while (lines.at(-1) === "") lines.pop();
  return lines.join("\n");
}
