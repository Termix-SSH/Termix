import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { Terminal } from "@xterm/xterm";
import { useTranslation } from "@/app-api";
import type { getDefaultAppearance } from "../terminal-api";
import { isWindowAway } from "../terminal-tools/watch/watch-store";
import { applyTerminalPadding } from "../terminal/terminal-padding";
import { MARK_GUTTER } from "../terminal/shell/command-marks";
import { TimeColumn } from "../look/time-column";
import { markLabel } from "../terminal/shell/describe-command";
import { nextMarkView, type MarkView } from "../terminal/shell/mark-view";
import { ShellTracker } from "../terminal/shell/shell-tracker";

/** Command marks, times and program messages of the app's local terminal. */
export function useLocalShell(
  terminal: Terminal | null,
  look: {
    appearance: Awaited<ReturnType<typeof getDefaultAppearance>> | null;
    isVisible: boolean;
    name: string;
    fit: () => void;
  },
) {
  const { t } = useTranslation();
  const [mark, setMark] = useState<MarkView | null>(null);
  const [marked, setMarked] = useState(false);
  const shellRef = useRef<ShellTracker | null>(null);
  const timesRef = useRef<TimeColumn | null>(null);
  const spaceRef = useRef(() => {});
  const latest = useRef({ ...look, t });
  latest.current = { ...look, t };

  useEffect(() => {
    if (!terminal) return;
    const shell = new ShellTracker(terminal, {
      hostNames: () => [],
      onFirstMark: () => setMarked(true),
      onCommandEnd: () => {},
      onMessage: (text) => {
        const now = latest.current;
        if (now.appearance?.programNotifications === false) return;
        if (now.isVisible && !isWindowAway()) return;
        toast.info(now.t("terminalTools.programMessage", { host: now.name }), {
          description: text,
        });
      },
      onMark: (event, at, element) =>
        setMark((current) => nextMarkView(current, event, at, element)),
      label: (item) => markLabel(latest.current.t, item),
    });
    shellRef.current = shell;
    return () => {
      shellRef.current = null;
      shell.dispose();
    };
  }, [terminal]);

  const { appearance, fit } = look;
  const gutter =
    marked || appearance?.shellIntegration === "auto" ? MARK_GUTTER : 0;
  const showTimes = appearance?.showTimes === true;
  useEffect(() => {
    if (!terminal || !showTimes) return;
    const times = new TimeColumn(terminal, () => spaceRef.current());
    timesRef.current = times;
    return () => {
      timesRef.current = null;
      times.dispose();
    };
  }, [terminal, showTimes]);
  useEffect(() => {
    if (!terminal) return;
    spaceRef.current = () => {
      const times = timesRef.current;
      times?.offset(gutter);
      applyTerminalPadding(
        terminal,
        appearance?.padding,
        gutter + (times?.width ?? 0),
      );
      fit();
    };
    if (appearance || gutter) spaceRef.current();
  }, [terminal, appearance, gutter, fit]);

  return { shellRef, timesRef, mark, closeMark: () => setMark(null) };
}
