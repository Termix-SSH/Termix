import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { latestDevBranch } = require("./latest-dev-branch.cjs");

describe("latestDevBranch", () => {
  it("picks the highest semver dev branch", () => {
    expect(latestDevBranch(["dev-2.3.9", "dev-2.4.0", "dev-1.11.2"])).toBe(
      "dev-2.4.0",
    );
  });

  it("compares numerically, not lexically", () => {
    expect(latestDevBranch(["dev-2.10.0", "dev-2.9.0"])).toBe("dev-2.10.0");
  });

  it("ranks calendar versions above the old semver ones", () => {
    expect(
      latestDevBranch(["dev-2.9.1", "dev-26.10.0", "dev-26.9.0", "dev-3.0.0"]),
    ).toBe("dev-26.10.0");
    expect(latestDevBranch(["dev-26.12.0", "dev-27.1.0"])).toBe("dev-27.1.0");
  });

  it("ignores main and non-dev branches", () => {
    expect(latestDevBranch(["main", "feature/x", "dev-1.0.0"])).toBe(
      "dev-1.0.0",
    );
  });

  it("strips refs/heads/ prefixes", () => {
    expect(latestDevBranch(["refs/heads/dev-3.0.1"])).toBe("dev-3.0.1");
  });

  it("throws when there are no dev branches", () => {
    expect(() => latestDevBranch(["main", "feature/x"])).toThrow(
      /no dev-X\.Y\.Z branches/,
    );
  });

  it("skips maintenance branches of an older line once a newer stable is out", () => {
    const refs = ["dev-26.12.3", "dev-27.2.0"];
    expect(latestDevBranch(refs, { stable: "v27.1.0" })).toBe("dev-27.2.0");
    expect(latestDevBranch(["dev-26.12.10", "dev-26.12.9"])).toBe(
      "dev-26.12.10",
    );
    expect(() =>
      latestDevBranch(["dev-26.12.3"], { stable: "27.1.0" }),
    ).toThrow(/no dev-X\.Y\.Z branches/);
  });

  it("skips a dev branch whose version is already out", () => {
    expect(
      latestDevBranch(["dev-27.1.0", "dev-27.1.1"], { stable: "27.1.0" }),
    ).toBe("dev-27.1.1");
    expect(() =>
      latestDevBranch(["dev-27.1.0"], { stable: "27.1.0" }),
    ).toThrow();
  });

  it("keeps the current line before its first stable", () => {
    expect(
      latestDevBranch(["dev-26.12.2", "dev-27.1.0"], { stable: "26.12.1" }),
    ).toBe("dev-27.1.0");
  });
});
