import { describe, expect, it } from "vitest";
import {
  badIgnoreLine,
  ignoreLines,
  ignoreRules,
} from "../../../types/ignore-patterns.js";

describe("ignoreRules", () => {
  it.each([
    // pattern, path, folder, ignored
    ["*.log", "a.log", false, true],
    ["*.log", "deep/er/a.log", false, true],
    ["*.log", "a.logs", false, false],
    ["*.LOG", "A.log", false, true],
    ["node_modules/", "node_modules", true, true],
    ["node_modules/", "web/node_modules", true, true],
    ["node_modules/", "node_modules", false, false],
    ["/build", "build", true, true],
    ["/build", "web/build", true, false],
    ["web/build", "web/build", true, true],
    ["web/build", "a/web/build", true, false],
    ["web/*/tmp", "web/a/tmp", true, true],
    ["web/*/tmp", "web/a/b/tmp", true, false],
    ["web/**/tmp", "web/a/b/tmp", true, true],
    ["web/**/tmp", "web/tmp", true, true],
    ["web/**", "web", true, false],
    ["web/**", "web/a/b", false, true],
    ["**/cache", "a/b/cache", true, true],
    ["a?c", "abc", false, true],
    ["a?c", "ac", false, false],
    ["a?c", "a/c", false, false],
    ["*", "anything", false, true],
    ["f[1].txt", "f[1].txt", false, true],
    ["f[1].txt", "f1.txt", false, false],
    ["a.b", "axb", false, false],
    ["caf\u00e9", "cafe\u0301", false, true],
    ["", "a", false, false],
  ])("%s on %s", (pattern, path, folder, ignored) => {
    expect(ignoreRules(pattern ? [pattern] : [])(path, folder)).toBe(ignored);
  });

  it("always leaves Termix's own files alone", () => {
    const ignored = ignoreRules([]);
    expect(ignored("a/big.iso.x1.termix-part", false)).toBe(true);
    expect(ignored("a/big.iso.termix-replaced", false)).toBe(true);
    expect(ignored(".termix-trash", true)).toBe(true);
    expect(ignored("notes-about.termix-trash", false)).toBe(false);
    expect(ignored("termix-part", false)).toBe(false);
  });

  it("stays quick for a pattern made to be slow", () => {
    const ignored = ignoreRules([
      "*a".repeat(100) + "b",
      "**/a/".repeat(50) + "b",
    ]);
    const started = performance.now();
    expect(ignored(`${"a/".repeat(200)}${"a".repeat(255)}`, false)).toBe(false);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("the typed lines", () => {
  it("drops comments and empty lines", () => {
    expect(ignoreLines("# note\r\n\n  *.log  \nb/\n")).toEqual(["*.log", "b/"]);
  });

  it.each([
    [["*.log", "b/"], null],
    [["*.log", "!keep.log"], "!keep.log"],
    [["//"], "//"],
    [["x".repeat(301)], "x".repeat(301)],
    [Array.from({ length: 201 }, (_, i) => `n${i}`), "n200"],
  ])("finds the first bad one", (lines, bad) => {
    expect(badIgnoreLine(lines)).toBe(bad);
  });
});
