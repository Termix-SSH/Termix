import type { SessionBase } from "./session-base";
import { TimeColumn } from "../../look/time-column";
import { applyTerminalSpacing } from "./terminal-spacing";

/** The times exist only while the setting is on, so off costs nothing. */
export function syncTimeColumn(s: SessionBase): void {
  if (!s.term) return;
  if (!s.env.config.showTimes) {
    s.times?.dispose();
    s.times = null;
    return;
  }
  s.times ??= new TimeColumn(s.term, () => {
    applyTerminalSpacing(s);
    s.performFit();
  });
}
