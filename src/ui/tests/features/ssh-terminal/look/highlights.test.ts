import { beforeAll, describe, expect, it } from "vitest";
import { loadLinearRegex } from "../../../../features/ssh-terminal/lib/linear-regex";
import {
  MAX_HIGHLIGHT_LINE,
  compileHighlights,
  highlightSpans,
} from "../../../../features/ssh-terminal/look/highlights";
import {
  activeHighlightRules,
  readHighlightRules,
  readHostTerminalSettings,
  readUserSettings,
  type HighlightRule,
} from "../../../../../types/ssh-terminal/terminal-settings";

const rule = (
  pattern: string,
  extra: Partial<HighlightRule> = {},
): HighlightRule => ({
  id: pattern,
  pattern,
  regex: false,
  matchCase: false,
  color: "red",
  ...extra,
});

const found = (line: string, ...rules: HighlightRule[]) =>
  highlightSpans(line, compileHighlights(rules)).map(
    ({ start, end, color }) => [line.slice(start, end), color],
  );

beforeAll(() => loadLinearRegex());

describe("highlight matching", () => {
  it("finds text with or without case", () => {
    expect(found("Error error ERROR", rule("error"))).toHaveLength(3);
    expect(
      found("Error error ERROR", rule("error", { matchCase: true })),
    ).toEqual([["error", "red"]]);
    expect(found("a.b axb", rule("a.b"))).toEqual([["a.b", "red"]]);
  });

  it("finds regexes", () => {
    expect(found("exit 137 and 2", rule("\\d{3}", { regex: true }))).toEqual([
      ["137", "red"],
    ]);
    expect(found("WARN warn", rule("warn", { regex: true }))).toHaveLength(2);
    expect(found("abc", rule("x*", { regex: true }))).toEqual([]);
  });

  it("gives the first rule the text two rules want", () => {
    expect(
      found("disk full", rule("disk full", { color: "yellow" }), rule("full")),
    ).toEqual([["disk full", "yellow"]]);
  });

  it("keeps positions right for characters that change length", () => {
    expect(found("İ then DONE", rule("done"))).toEqual([["DONE", "red"]]);
  });

  it("leaves out a regex it can't run", () => {
    for (const bad of ["(", "(?=x)", "(a)\\1", "(a{1000}){1000}"]) {
      expect(compileHighlights([rule(bad, { regex: true })])).toEqual([]);
    }
  });

  it("can't be frozen by a slow pattern", () => {
    const line = `${"a".repeat(MAX_HIGHLIGHT_LINE - 1)}!`;
    const started = performance.now();
    expect(found(line, rule("(a+)+$", { regex: true }))).toEqual([]);
    expect(found(line, rule("(a|a)*b", { regex: true }))).toEqual([]);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("stops at the length and match limits", () => {
    const long = `${"x".repeat(MAX_HIGHLIGHT_LINE)}needle`;
    expect(found(long, rule("needle"))).toEqual([]);
    expect(found("a ".repeat(1000), rule("a"))).toHaveLength(200);
  });
});

describe("highlight settings", () => {
  it("drops stored rules that don't fit", () => {
    const rules = readHighlightRules(
      JSON.stringify([
        rule("ok"),
        rule(""),
        rule("x".repeat(201)),
        { ...rule("color"), color: "#ff0000" },
        { pattern: "no id", color: "red" },
        null,
      ]),
    );
    expect(rules).toEqual([rule("ok")]);
    expect(readHighlightRules("not json")).toEqual([]);
    expect(
      readHighlightRules(
        Array.from({ length: 80 }, (_unused, i) => rule(`r${i}`)),
      ),
    ).toHaveLength(50);
  });

  it("reads the user's list and the host's override", () => {
    expect(readUserSettings({ highlights: [rule("mine")] }).highlights).toEqual(
      [rule("mine")],
    );
    const host = readHostTerminalSettings({
      hostHighlights: { rules: [rule("theirs")], replace: true },
      kittyKeyboard: false,
      fontLigatures: true,
    });
    expect(host.hostHighlights).toEqual({
      rules: [rule("theirs")],
      replace: true,
    });
    expect(host.kittyKeyboard).toBe(false);
    expect(host.fontLigatures).toBe(true);
    expect(readHostTerminalSettings({}).kittyKeyboard).toBe(true);
  });

  it("adds the host's rules to the user's or replaces them", () => {
    const mine = [rule("mine")];
    const theirs = [rule("theirs")];
    expect(
      activeHighlightRules({ rules: theirs, replace: false }, mine),
    ).toEqual([...theirs, ...mine]);
    expect(
      activeHighlightRules({ rules: theirs, replace: true }, mine),
    ).toEqual(theirs);
    expect(activeHighlightRules(undefined, mine)).toEqual(mine);
  });
});
