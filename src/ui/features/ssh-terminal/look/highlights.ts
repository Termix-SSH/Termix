/** Which parts of a line the user's highlights color. */
import type {
  HighlightColor,
  HighlightRule,
} from "../../../../types/ssh-terminal/terminal-settings";
import {
  literalMatcher,
  regexMatcher,
  type TextMatcher,
} from "../lib/linear-regex";

/** A line longer than this is colored only this far. */
export const MAX_HIGHLIGHT_LINE = 4096;
const MAX_SPANS = 200;

export interface CompiledHighlight {
  color: HighlightColor;
  matcher: TextMatcher;
}

export interface HighlightSpan {
  start: number;
  end: number;
  color: HighlightColor;
}

/** Rules ready to run. A regex is left out until RE2 is loaded. */
export function compileHighlights(rules: HighlightRule[]): CompiledHighlight[] {
  const compiled: CompiledHighlight[] = [];
  for (const rule of rules) {
    const matcher = rule.regex
      ? regexMatcher(rule.pattern, rule.matchCase)
      : literalMatcher(rule.pattern, rule.matchCase);
    if (matcher) compiled.push({ color: rule.color, matcher });
  }
  return compiled;
}

/** The colored parts of one line. Where two rules meet, the first one wins. */
export function highlightSpans(
  line: string,
  compiled: CompiledHighlight[],
): HighlightSpan[] {
  const text = line.slice(0, MAX_HIGHLIGHT_LINE);
  const spans: HighlightSpan[] = [];
  const taken = new Uint8Array(text.length);
  for (const { matcher, color } of compiled) {
    if (spans.length >= MAX_SPANS) break;
    matcher.each(text, (start, end) => {
      for (let i = start; i < end; i++) if (taken[i]) return true;
      taken.fill(1, start, end);
      spans.push({ start, end, color });
      return spans.length < MAX_SPANS;
    });
  }
  return spans;
}
