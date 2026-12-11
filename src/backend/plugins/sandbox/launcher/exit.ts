/**
 * What the launcher exits with, and logs, when core stops. Docker shows the
 * launcher's exit code as the container's, so a core ended by a signal must
 * give that signal's code: 137 for SIGKILL, which is what the kernel sends
 * when the container runs out of memory, and 143 only for SIGTERM.
 */
import fs from "node:fs";
import os from "node:os";

/** Core's own exit code, or 128 plus the number of the signal that ended it. */
export function exitCodeFor(
  code: number | null,
  signal: NodeJS.Signals | null,
): number {
  if (code !== null) return code;
  if (!signal) return 1;
  return 128 + (os.constants.signals[signal] ?? os.constants.signals.SIGTERM);
}

/**
 * How many processes the kernel has ended in this container for going over its
 * memory limit, or null when there is no cgroup to ask.
 */
export function readOomKills(
  read: (file: string) => string = (file) => fs.readFileSync(file, "utf8"),
): number | null {
  for (const file of [
    "/sys/fs/cgroup/memory.events",
    "/sys/fs/cgroup/memory/memory.oom_control",
  ]) {
    let text: string;
    try {
      text = read(file);
    } catch {
      continue;
    }
    const match = /^oom_kill (\d+)$/m.exec(text);
    if (match) return Number(match[1]);
  }
  return null;
}

export interface OomTracker {
  /** A plugin process ended by a SIGKILL the launcher didn't send. */
  pluginKilled(): void;
  /** Whether an out-of-memory kill is left over for core. */
  coreRanOutOfMemory(): boolean;
}

/**
 * The kernel doesn't say which process it stopped for memory, and the count
 * is the whole container's. Each plugin ended by a SIGKILL the launcher didn't
 * send takes one kill, so only the kills left over are core's. Kills from
 * before the launcher started don't count.
 */
export function createOomTracker(
  read: () => number | null = () => readOomKills(),
): OomTracker {
  const atStart = read() ?? 0;
  let pluginKills = 0;
  return {
    pluginKilled() {
      pluginKills += 1;
    },
    coreRanOutOfMemory() {
      const now = read();
      return now !== null && now - atStart > pluginKills;
    },
  };
}

/** The line to log when a signal ended core, or null when it exited itself. */
export function stopMessage(
  signal: NodeJS.Signals | null,
  outOfMemory: boolean,
  limitMb: number | null,
): string | null {
  if (!signal) return null;
  if (signal === "SIGKILL" && outOfMemory) {
    const limit = limitMb === null ? "" : ` of ${limitMb} MB`;
    return (
      `Termix ran out of memory: the container went over its limit${limit}` +
      " and the kernel stopped it. Raise the container's memory limit, or" +
      " turn off plugins you don't use."
    );
  }
  return `Termix was stopped by ${signal}`;
}
