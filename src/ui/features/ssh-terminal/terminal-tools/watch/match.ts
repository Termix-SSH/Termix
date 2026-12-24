import { stripAnsi } from "../../../../../types/ssh-terminal/password-prompt";
import type { HighlightColor } from "../../../../../types/ssh-terminal/terminal-settings";
import {
  linearRegexReady,
  literalMatcher,
  regexMatcher,
} from "../../lib/linear-regex";

export type WatchKind = "match" | "quiet" | "activity" | "command";

export interface EndedCommand {
  /** Null when the shell did not say. */
  exit: number | null;
  ms: number;
}

export interface WatchRule {
  id: string;
  name: string;
  kind: WatchKind;
  /** The text or regex a match rule looks for. */
  pattern?: string;
  regex?: boolean;
  /**
   * How long a quiet rule waits after the last output, or the shortest
   * command a command rule tells about.
   */
  seconds?: number;
  /** Colors a match rule's text while the rule is on. */
  color?: HighlightColor;
}

export const ALERT_GAP_MS = 30_000;
const MAX_LINE_LENGTH = 4096;
// Output right after a key press is usually just its echo.
const ECHO_WINDOW_MS = 500;
// An escape code cut off at the end of a chunk continues in the next one.
const PARTIAL_ESCAPE = /\x1b(?:\[[0-9:;<=>?!]*|\][^\x07\x1b]*|[()#%*+])?$/;

function compile(rule: WatchRule): { test(text: string): boolean } | null {
  if (!rule.pattern) return null;
  if (!rule.regex) return literalMatcher(rule.pattern, false);
  const linear = regexMatcher(rule.pattern, false);
  if (linear) return linear;
  // A rule saved before with syntax RE2 lacks (lookaround, back references),
  // or RE2 not loaded yet.
  try {
    return new RegExp(rule.pattern, "i");
  } catch {
    return null;
  }
}

/** An i18n key when the rule can't be saved, otherwise null. */
export function validateWatchRule(rule: WatchRule): string | null {
  if (!rule.name.trim()) return "terminalTools.watch.nameRequired";
  if (rule.kind === "match") {
    if (!rule.pattern) return "terminalTools.watch.patternRequired";
    // A new rule must be one RE2 can run.
    const usable =
      rule.regex && linearRegexReady()
        ? regexMatcher(rule.pattern, false)
        : compile(rule);
    if (!usable) return "terminalTools.watch.badRegex";
  }
  const timed = rule.kind === "quiet" || rule.kind === "command";
  if (timed && !((rule.seconds ?? 0) >= 1)) {
    return "terminalTools.watch.secondsRequired";
  }
  return null;
}

export interface WatchHit {
  /** The line that matched. Stays in the browser, it can hold secrets. */
  line?: string;
  command?: EndedCommand;
}

export interface WatchTracker {
  noteInput: (now: number) => void;
  /** Away means the terminal is behind another tab or the window has no focus. */
  feed: (chunk: string, now: number, away: boolean) => WatchHit | null;
  tick: (now: number, away: boolean) => WatchHit | null;
  ended: (command: EndedCommand, away: boolean) => WatchHit | null;
}

export function createWatchTracker(rule: WatchRule): WatchTracker {
  const regex = rule.kind === "match" ? compile(rule) : null;
  const waitMs = (rule.seconds ?? 0) * 1000;
  let carry = "";
  let line = "";
  let lastFired = -Infinity;
  let lastInput = -Infinity;
  let lastOutput = 0;
  let armed = false;

  function fire(now: number, hit: WatchHit): WatchHit | null {
    if (now - lastFired < ALERT_GAP_MS) return null;
    lastFired = now;
    return hit;
  }

  function scan(chunk: string, now: number): WatchHit | null {
    if (!regex) return null;
    let raw = carry + chunk;
    carry = raw.match(PARTIAL_ESCAPE)?.[0] ?? "";
    if (carry) raw = raw.slice(0, -carry.length);
    const parts = (line + stripAnsi(raw)).split(/\r\n|\n|\r/);
    line = (parts.pop() ?? "").slice(-MAX_LINE_LENGTH);
    let hit: WatchHit | null = null;
    for (const part of [...parts, line]) {
      if (!hit && regex.test(part.slice(-MAX_LINE_LENGTH))) {
        hit = { line: part.trim().slice(0, 300) };
      }
    }
    if (!hit) return null;
    // The unfinished line counted once, so it can't fire again as it grows.
    line = "";
    return fire(now, hit);
  }

  return {
    noteInput(now) {
      lastInput = now;
    },
    feed(chunk, now, away) {
      if (rule.kind === "match") return scan(chunk, now);
      if (rule.kind === "activity") return away ? fire(now, {}) : null;
      lastOutput = now;
      if (now - lastInput > ECHO_WINDOW_MS) armed = true;
      return null;
    },
    ended(command, away) {
      if (rule.kind !== "command" || !away) return null;
      return command.ms >= waitMs ? { command } : null;
    },
    tick(now, away) {
      if (rule.kind !== "quiet" || !armed || !away) return null;
      if (now - lastOutput < waitMs) return null;
      armed = false;
      return fire(now, {});
    },
  };
}
