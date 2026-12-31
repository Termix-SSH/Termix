import { describe, expect, it } from "vitest";
import { createRequire } from "module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { dockerTags, floatingTags, parseArgs } = require("./docker-tags.cjs");

const root = path.resolve(__dirname, "..");
const workflow = (name: string) =>
  fs.readFileSync(path.join(root, ".github", "workflows", name), "utf8");

describe("docker tags", () => {
  it("keeps every old stable tag on the one image", () => {
    expect(
      dockerTags({ version: "27.1.0", buildType: "Production" }).sort(),
    ).toEqual(
      [
        "27.1.0",
        "27.1.0-full",
        "27.1.0-minimal",
        "latest",
        "latest-full",
        "latest-minimal",
        "27.1",
        "27.1-full",
        "27.1-minimal",
      ].sort(),
    );
  });

  it("keeps every old beta tag on the one image", () => {
    expect(
      dockerTags({ version: "27.1.0-beta.2", buildType: "Beta" }).sort(),
    ).toEqual(
      [
        "27.1.0-beta.2",
        "27.1.0-beta.2-full",
        "27.1.0-beta.2-minimal",
        "beta",
        "beta-full",
        "beta-minimal",
      ].sort(),
    );
  });

  it("leaves latest and beta for the promote step when asked", () => {
    expect(
      dockerTags({
        version: "27.1.0",
        buildType: "Production",
        floating: false,
      }),
    ).toEqual(["27.1.0", "27.1.0-full", "27.1.0-minimal"]);
    expect(floatingTags("Production")).toEqual([
      "latest",
      "latest-full",
      "latest-minimal",
    ]);
    expect(floatingTags("Beta")).toEqual(["beta", "beta-full", "beta-minimal"]);
  });

  it("moves the line tag with latest, and only the line tag for maintenance", () => {
    expect(floatingTags("Production", "27.1.2")).toEqual([
      "latest",
      "latest-full",
      "latest-minimal",
      "27.1",
      "27.1-full",
      "27.1-minimal",
    ]);
    expect(floatingTags("Maintenance", "26.12.3")).toEqual([
      "26.12",
      "26.12-full",
      "26.12-minimal",
    ]);
    expect(() => floatingTags("Maintenance")).toThrow();
    expect(() => floatingTags("Maintenance", "26.12.3-beta.1")).toThrow();
  });

  it("keeps the dev tags", () => {
    expect(dockerTags({ version: "27.1.0", buildType: "Development" })).toEqual(
      ["dev-27.1.0", "dev-latest"],
    );
  });

  it("refuses bad input", () => {
    expect(() =>
      dockerTags({ version: "latest", buildType: "Production" }),
    ).toThrow();
    expect(() =>
      dockerTags({ version: "27.1.0 x", buildType: "Production" }),
    ).toThrow();
    expect(() =>
      dockerTags({ version: "27.1.0", buildType: "Nightly" }),
    ).toThrow();
    expect(() => floatingTags("Development")).toThrow();
    expect(() => parseArgs(["--profile", "full"])).toThrow();
  });

  it("is what the image workflows use, with no per image matrix", () => {
    for (const name of ["docker.yml", "docker-promote.yml"]) {
      const text = workflow(name);
      expect(text).toContain("scripts/docker-tags.cjs");
      expect(text).not.toContain("ghcr.io/lukegus/termix");
      expect(text).not.toMatch(/matrix:|profile|PROFILE|SUFFIX/);
    }
  });
});
