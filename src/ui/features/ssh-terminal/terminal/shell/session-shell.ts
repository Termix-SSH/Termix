import { toast } from "sonner";
import type { Terminal } from "@xterm/xterm";
import {
  isWindowAway,
  noteCommandEnd,
} from "../../terminal-tools/watch/watch-store";
import type { SessionBase } from "../session/session-base";
import { applyTerminalSpacing } from "../session/terminal-spacing";
import { markLabel } from "./describe-command";
import { nextMarkView } from "./mark-view";
import { ShellTracker } from "./shell-tracker";

function hostName(s: SessionBase): string {
  const { name, ip } = s.props.hostConfig;
  return name || ip;
}

function onMessage(s: SessionBase, text: string): void {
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
  s: SessionBase,
  term: Terminal,
): ShellTracker {
  return new ShellTracker(term, {
    hostNames: () => [s.props.hostConfig.ip, s.props.hostConfig.name ?? ""],
    onFirstMark: () => {
      if (s.disposed) return;
      applyTerminalSpacing(s);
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
