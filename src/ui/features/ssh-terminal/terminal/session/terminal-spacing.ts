import type { SessionBase } from "./session-base";
import { applyTerminalPadding } from "../terminal-padding";
import { MARK_GUTTER } from "../shell/command-marks";

/** Room for the command marks, while this host's shell marks commands. */
export function markGutter(s: SessionBase): number {
  const { shellIntegration, autoTmux } = s.env.config;
  const expected = shellIntegration === "auto" && !autoTmux && !s.props.link;
  return expected || s.shell?.marked ? MARK_GUTTER : 0;
}

/** Space around the text: the set padding, then the marks and the times. */
export function applyTerminalSpacing(s: SessionBase): void {
  const term = s.term;
  if (!term) return;
  const marks = markGutter(s);
  s.times?.offset(marks);
  applyTerminalPadding(
    term,
    s.env.config.padding,
    marks + (s.times?.width ?? 0),
  );
}
