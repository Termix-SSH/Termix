import { toast } from "sonner";
import type { Terminal } from "@xterm/xterm";
import {
  isWindowAway,
  noteCommandEnd,
} from "../../terminal-tools/watch/watch-store";
import { applyTerminalPadding } from "../terminal-padding";
import type { TerminalSession } from "../session/terminal-session";
import { MARK_GUTTER } from "./command-marks";
import { markLabel } from "./describe-command";
import { nextMarkView } from "./mark-view";
import { ShellTracker } from "./shell-tracker";

/** Reserved up front where marks will come, so the text does not move later. */
export function markGutter(s: TerminalSession): number {
  const { shellIntegration, autoTmux } = s.env.config;
  const expected = shellIntegration === "auto" && !autoTmux && !s.props.link;
  return expected || s.shell?.marked ? MARK_GUTTER : 0;
}

function hostName(s: TerminalSession): string {
  const { name, ip } = s.props.hostConfig;
  return name || ip;
}

function onMessage(s: TerminalSession, text: string): void {
  if (s.env.config.programNotifications === false) return;
  if (s.props.isVisible && !isWindowAway()) return;
  toast.info(s.t("terminalTools.programMessage", { host: hostName(s) }), {
    description: text,
  });
  const { id } = s.props.hostConfig;
  if (typeof id !== "number" || s.props.isQuickConnect) return;
  void s.env.api.post("/program-message", { hostId: id, text }).catch(() => {
    // The toast already told the user.
  });
}

export function createSessionShell(
  s: TerminalSession,
  term: Terminal,
): ShellTracker {
  return new ShellTracker(term, {
    hostNames: () => [s.props.hostConfig.ip, s.props.hostConfig.name ?? ""],
    onFirstMark: () => {
      if (s.disposed) return;
      applyTerminalPadding(term, s.env.config.padding, markGutter(s));
      s.performFit();
    },
    onCommandStart: (text) => s.tracker.commandStarted(text),
    onCommandEnd: (command) => {
      const tabId = s.props.sessionTabId;
      if (tabId) noteCommandEnd(tabId, command);
    },
    onMessage: (text) => onMessage(s, text),
    onMark: (event, mark, element) =>
      s.set({ mark: nextMarkView(s.state.mark, event, mark, element) }),
    label: (mark) => markLabel(s.t, mark),
  });
}
