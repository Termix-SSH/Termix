/**
 * Text and regex matching that can't freeze the tab. Regexes run on RE2,
 * whose time grows only with the length of the line, loaded when first used.
 */
import type { RE2JS } from "re2js";

export interface TextMatcher {
  /** Calls back with every match as [start, end) until it returns false. */
  each(text: string, found: (start: number, end: number) => boolean): void;
  test(text: string): boolean;
}

let engine: typeof RE2JS | null = null;
let loading: Promise<void> | null = null;

export function loadLinearRegex(): Promise<void> {
  loading ??= import("re2js").then(
    (module) => {
      engine = module.RE2JS;
    },
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

export const linearRegexReady = () => engine !== null;

/** Lower case that keeps every character where it was. */
function lower(text: string): string {
  const all = text.toLowerCase();
  if (all.length === text.length) return all;
  return Array.from(text, (c) => {
    const small = c.toLowerCase();
    return small.length === c.length ? small : c;
  }).join("");
}

export function literalMatcher(
  pattern: string,
  matchCase: boolean,
): TextMatcher {
  const needle = matchCase ? pattern : lower(pattern);
  const fold = (text: string) => (matchCase ? text : lower(text));
  return {
    each(text, found) {
      if (!needle) return;
      const hay = fold(text);
      let at = hay.indexOf(needle);
      while (at >= 0 && found(at, at + needle.length)) {
        at = hay.indexOf(needle, at + needle.length);
      }
    },
    test: (text) => !!needle && fold(text).includes(needle),
  };
}

/** Null when RE2 is not loaded yet or does not understand the pattern. */
export function regexMatcher(
  pattern: string,
  matchCase: boolean,
): TextMatcher | null {
  if (!engine) return null;
  let regex: RE2JS;
  try {
    regex = engine.compile(pattern, matchCase ? 0 : engine.CASE_INSENSITIVE);
  } catch {
    return null;
  }
  return {
    each(text, found) {
      const matcher = regex.matcher(text);
      while (matcher.find()) {
        const start = matcher.start();
        const end = matcher.end();
        if (end > start && !found(start, end)) return;
      }
    },
    test: (text) => regex.matcher(text).find(),
  };
}
