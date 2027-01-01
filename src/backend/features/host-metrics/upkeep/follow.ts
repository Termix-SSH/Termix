/** Follows an update that runs on a host, across lost connections. */
import { sampleSections, scriptError } from "../../../hosts/scripts/index.js";
import type { ExecResult } from "../../../hosts/commands.js";
import { WARN } from "./posix.js";
import { failReason } from "./parse.js";
import { UpkeepError } from "./host-shell.js";

/** Longest output kept for one host. The end says the most. */
const MAX_OUTPUT = 64 * 1024;
/** No sign of life for this long, while the host answers, means it died. */
const DEAD_MS = 90_000;
/** How long to keep trying a host that does not answer. */
const LOST_MS = 30 * 60_000;
const POLL_MS = 2_000;
const RETRY_MS = [3_000, 5_000, 10_000, 20_000, 30_000];

interface Step {
  gone: boolean;
  beat: string;
  code: number | null;
  next: number;
  size: number;
  log: string;
}

function parseStep(stdout: string): Step | null {
  // The log is last and can hold anything, so it is cut off first.
  const at = /(^|\n)@@LOG\r?\n/.exec(stdout);
  const head = sampleSections(at ? stdout.slice(0, at.index) : stdout);
  const gone = "GONE" in head;
  if (!gone && (!at || !("SIZE" in head))) return null;
  const code = /^\d+$/.test(head.CODE ?? "") ? Number(head.CODE) : null;
  return {
    gone,
    beat: head.BEAT ?? "",
    code,
    next: Number(head.NEXT) || 0,
    size: Number(head.SIZE) || 0,
    log: at ? stdout.slice(at.index + at[0].length) : "",
  };
}

export interface FollowDeps {
  read: (offset: number) => Promise<ExecResult>;
  /** Called before each new try after the host stopped answering. */
  reconnect: () => void;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  onOutput: (text: string) => void;
  onLost: (lost: boolean) => void;
}

/** Joins new text to what there is and keeps the end. */
export function keepEnd(text: string): string {
  return text.length > MAX_OUTPUT ? text.slice(-MAX_OUTPUT) : text;
}

/** Ends once the update did. Throws an `UpkeepError` when it can't tell. */
export async function follow(deps: FollowDeps): Promise<number> {
  let offset = 0;
  let beat = "";
  let beatAt = deps.now();
  let lostAt: number | null = null;
  let tries = 0;
  for (;;) {
    let step: Step | null;
    try {
      step = parseStep((await deps.read(offset)).stdout);
      if (!step) throw new Error("The host gave no answer");
    } catch (error) {
      lostAt ??= deps.now();
      if (deps.now() - lostAt > LOST_MS) {
        throw new UpkeepError(
          "lost",
          error instanceof Error ? error.message : null,
        );
      }
      deps.onLost(true);
      deps.reconnect();
      await deps.sleep(RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
      continue;
    }
    if (lostAt !== null) {
      lostAt = null;
      tries = 0;
      beatAt = deps.now();
      deps.onLost(false);
    }
    if (step.gone) {
      throw new UpkeepError(beat ? "cut_off" : "not_started");
    }
    if (step.log) deps.onOutput(step.log);
    offset = step.next;
    if (offset < step.size) continue;
    if (step.code !== null) return step.code;
    if (step.beat !== beat) {
      beat = step.beat;
      beatAt = deps.now();
    } else if (deps.now() - beatAt > DEAD_MS) {
      throw new UpkeepError("cut_off");
    }
    await deps.sleep(POLL_MS);
  }
}

/** The one thing to say about a finished update besides its output. */
export function warningOf(output: string): string | null {
  const line = output.split("\n").find((entry) => entry.startsWith(WARN));
  return line ? line.slice(WARN.length).trim() : null;
}

/** The output as people see it, with no marker lines. */
export function readable(output: string): string {
  return output
    .replace(/^SCRIPT_(WARN|ERR):/gm, "")
    .replace(/(?<!\r)\r+\n/g, "\n")
    .replace(/(?<![^\n])[^\n]*\r/g, "");
}

export function updateFailure(output: string): UpkeepError {
  return new UpkeepError("failed", scriptError(output) || failReason(output));
}
