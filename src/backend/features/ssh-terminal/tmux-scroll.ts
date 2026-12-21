import { TMUX_PATH_LINE } from "./tmux-path.js";
import { escapeSingleQuoted } from "../../../types/shell-quote.js";
/**
 * The tmux command that scrolls a session's active pane. Up enters copy mode
 * first; -e leaves it again once the pane is scrolled back to the bottom.
 */
export function tmuxScrollScript(
  sessionName: string,
  direction: "up" | "down",
  lines: number,
): string {
  const target = `'=${escapeSingleQuoted(sessionName)}:'`;
  const count = Math.min(Math.max(Math.round(lines) || 1, 1), 200);
  const scroll = `send-keys -t ${target} -X -N ${count} scroll-${direction}`;
  const command =
    direction === "up"
      ? `tmux copy-mode -e -t ${target} \\; ${scroll}`
      : `tmux ${scroll} 2>/dev/null || true`;
  return `${TMUX_PATH_LINE}\n${command}\n`;
}
