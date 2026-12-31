import semver from "semver";
import { describe, expect, it } from "vitest";
import { isPrerelease } from "@/lib/prerelease";

describe("isPrerelease", () => {
  it("agrees with semver", () => {
    for (const version of [
      "1.2.0",
      "1.2.0-beta.1",
      "v27.1.0-beta.12",
      "27.1.0-rc-2.x+build.5",
      "27.1.0+build-5",
      " 1.2.0-beta.1 ",
      "1.2-beta",
      "1.2.0-",
      "1.2.0-beta..1",
      "dev",
      "",
    ])
      expect(isPrerelease(version), version).toBe(
        Boolean(semver.valid(version) && semver.prerelease(version)),
      );
  });

  it("is false without a version", () => {
    expect(isPrerelease(null)).toBe(false);
    expect(isPrerelease(undefined)).toBe(false);
  });
});
