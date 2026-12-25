import type { CommandMark } from "./command-marks";

type Translate = (key: string, options?: Record<string, unknown>) => string;

export function formatRunTime(ms: number): string {
  if (ms < 10_000) return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** How a command ended and how long it ran, as one line. */
export function describeCommand(
  t: Translate,
  { exit, ms }: { exit: number | null; ms: number | null },
): string {
  const state =
    exit === null
      ? t("terminalTools.commands.ended")
      : t("terminalTools.commands.exitCode", { code: exit });
  return ms === null ? state : `${state} | ${formatRunTime(ms)}`;
}

export function markLabel(t: Translate, mark: CommandMark): string {
  return mark.end
    ? describeCommand(t, mark)
    : t("terminalTools.commands.running");
}
