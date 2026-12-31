import { describe, expect, it } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const {
  betaTitle,
  groupCommits,
  renderBody,
} = require("./generate-beta-body.cjs");

describe("generate-beta-body", () => {
  it("groups commits by their prefix", () => {
    expect(
      groupCommits([
        "feat: add beta channel",
        "fix(sync): keep links",
        "chore: bump deps",
        "Plain message",
      ]),
    ).toEqual({
      features: ["add beta channel"],
      fixes: ["keep links"],
      other: ["bump deps", "Plain message"],
    });
  });

  it("names the beta", () => {
    expect(betaTitle("26.11.0-beta.2")).toBe("26.11.0 Beta 2");
  });

  it("links feedback with the version and lists the changes", () => {
    const body = renderBody({
      version: "26.11.0-beta.2",
      branch: "dev-26.11.0",
      sha: "abc",
      prev: "v26.11.0-beta.1",
      subjects: ["feat: one", "fix: two"],
    });
    expect(body).toContain("termix-version=26.11.0-beta.2");
    expect(body).toContain("## What to test in 26.11.0 Beta 2");
    expect(body).toContain("Try these:\n\n- one");
    expect(body).toContain("Check they stay fixed:\n\n- two");
    expect(body).toContain("compare/v26.11.0-beta.1...abc");
    expect(body).toContain("diagnostics report");
    expect(body).not.toMatch(/[\u2013\u2014\u00b7]/);
    expect(body).not.toMatch(/^- \*\*/m);
  });

  it("says so when there is nothing to compare against", () => {
    const body = renderBody({
      version: "26.11.0-beta.1",
      branch: "dev-26.11.0",
      sha: "abc",
      prev: "",
      subjects: [],
    });
    expect(body).toContain("First beta of this version.");
  });

  it("says there is nothing new when only chores landed", () => {
    const body = renderBody({
      version: "27.1.0-beta.3",
      branch: "dev-27.1.0",
      sha: "def",
      prev: "v27.1.0-beta.2",
      subjects: ["chore: update translations"],
    });
    expect(body).toContain("Nothing new to try since v27.1.0-beta.2.");
    expect(body).toContain("<summary>Other changes</summary>");
    expect(body).not.toMatch(/plugin/i);
  });
});
