import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import {
  baseImages,
  buildArgs,
  fixablePackages,
  improved,
  nodeSecurityReleases,
  planFromLabels,
  rebuildDockerfile,
  tagMoves,
  targetVersions,
  variantsOf,
} from "./image-rebuild.mjs";

const root = path.resolve(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

const release = (tagName: string, publishedAt: string, pre = false) => ({
  tagName,
  publishedAt,
  isPrerelease: pre,
  isDraft: false,
});

const releases = [
  release("v27.1.0", "2027-02-01T00:00:00Z"),
  release("v27.1.0-beta.1", "2026-12-23T00:00:00Z", true),
  release("v26.12.2", "2026-12-21T00:00:00Z"),
  release("v26.12.1", "2026-12-11T00:00:00Z"),
  release("v26.11.3", "2026-11-21T00:00:00Z"),
  release("sdk-v2.13.1", "2026-12-11T00:00:00Z"),
];

describe("image-rebuild versions", () => {
  it("takes the newest stable and the line still being fixed", () => {
    expect(targetVersions(releases, new Date("2027-03-01"))).toEqual([
      "27.1.0",
      "26.12.2",
    ]);
    expect(targetVersions(releases, new Date("2027-05-02"))).toEqual([
      "27.1.0",
    ]);
  });

  it("adds a newer beta for test runs only", () => {
    const before = releases.filter((r) => r.tagName !== "v27.1.0");
    expect(targetVersions(before, new Date("2026-12-22"))).toEqual(["26.12.2"]);
    expect(
      targetVersions(before, new Date("2026-12-22"), { test: true }),
    ).toEqual(["26.12.2", "27.1.0-beta.1"]);
    expect(
      targetVersions(releases, new Date("2027-03-01"), { test: true }),
    ).toEqual(["27.1.0", "26.12.2"]);
  });
});

describe("image-rebuild findings", () => {
  const match = (name: string, type: string, state: string) => ({
    artifact: { name, type },
    vulnerability: { id: "CVE-1", fix: { state } },
  });

  it("counts Debian packages with a fix, once each", () => {
    expect(
      fixablePackages({
        matches: [
          match("libssl3t64", "deb", "fixed"),
          match("libssl3t64", "deb", "fixed"),
          match("nginx", "deb", "not-fixed"),
          match("ws", "npm", "fixed"),
        ],
      }),
    ).toEqual(["libssl3t64 CVE-1"]);
  });

  it("finds Node security releases of the same major", () => {
    const index = [
      { version: "v27.0.1", security: true },
      { version: "v26.15.1", security: false },
      { version: "v26.15.0", security: true },
      { version: "v26.13.1", security: true },
    ];
    expect(nodeSecurityReleases(index, "v26.13.1")).toEqual(["26.15.0"]);
    expect(nodeSecurityReleases(index, "v26.15.1")).toEqual([]);
  });

  it("is better only when something got fixed", () => {
    const before = { packages: ["a", "b"], node: ["26.15.0"] };
    expect(improved(before, before)).toBe(false);
    expect(improved(before, { packages: ["a"], node: before.node })).toBe(true);
    expect(improved(before, { packages: before.packages, node: [] })).toBe(
      true,
    );
  });
});

describe("image-rebuild Dockerfile", () => {
  const dockerfile = read("docker/Dockerfile");
  const bases = Object.fromEntries(
    baseImages(dockerfile).map((image) => [image, `sha256:${"a".repeat(64)}`]),
  );

  it("moves every base and upgrades only the shipped stage", () => {
    expect(Object.keys(bases)).toEqual(["node:26-slim", "debian:trixie-slim"]);
    const out = rebuildDockerfile(dockerfile, bases);
    for (const line of out.split("\n").filter((l) => /^FROM .*@/.test(l))) {
      expect(line).toContain("a".repeat(64));
    }
    expect(out.match(/upgrade -y/g)).toHaveLength(1);
    expect(out.indexOf("upgrade -y")).toBeGreaterThan(
      out.lastIndexOf("\nFROM "),
    );
  });

  it("stops when a base or the update line is missing", () => {
    expect(() => rebuildDockerfile(dockerfile, {})).toThrow("no new digest");
    expect(() => rebuildDockerfile("FROM scratch\n", {})).toThrow(
      "no apt-get update",
    );
  });

  it("knows the one image and the three profiles of 26.12", () => {
    expect(variantsOf(dockerfile)).toEqual([
      { profile: "", suffixes: ["", "-full", "-minimal"] },
    ]);
    expect(
      variantsOf("ARG PLUGIN_PROFILE=standard\n").map((v) => v.profile),
    ).toEqual(["standard", "full", "minimal"]);
  });

  it("records what it was built from in labels that read back", () => {
    const plan = {
      version: "27.1.0",
      revision: "abc",
      rebuild: 2,
      epoch: 1800000000,
      bases,
    };
    const args = buildArgs(plan, { profile: "" }, "source");
    const labels = Object.fromEntries(
      args
        .filter((_, i) => args[i - 1] === "--label")
        .map((pair) => {
          const at = pair.indexOf("=");
          return [pair.slice(0, at), pair.slice(at + 1)];
        }),
    );
    expect(planFromLabels(labels)).toEqual(plan);
    expect(args).toContain("SOURCE_DATE_EPOCH=1800000000");
    expect(() => planFromLabels({})).toThrow("no rebuild labels");
  });
});

describe("image-rebuild tags", () => {
  const moves = (
    tags: Record<string, string>,
    version: string,
    suffixes = [""],
  ) =>
    tagMoves(
      { version, rebuild: 2, suffixes },
      (tag: string) => tags[tag] ?? null,
    ).map((m) => `${m.tag}=${m.to}`);

  it("moves the version, its line and latest, version last", () => {
    expect(
      moves({ "27.1.0": "old", latest: "old", "27.1": "old" }, "27.1.0"),
    ).toEqual([
      "27.1.0-r2=new",
      "27.1.0-r1=old",
      "latest=new",
      "27.1=new",
      "27.1.0=new",
    ]);
  });

  it("leaves latest on a newer line and makes a missing line tag", () => {
    expect(moves({ "26.12.2": "old", latest: "newer" }, "26.12.2")).toEqual([
      "26.12.2-r2=new",
      "26.12.2-r1=old",
      "26.12=new",
      "26.12.2=new",
    ]);
  });

  it("keeps the first release name and skips names a repository lacks", () => {
    const tags = {
      "27.1.0": "r2",
      "27.1.0-full": "r2",
      "27.1.0-r1": "old",
      "latest-full": "r2",
      "27.1": "newer",
    };
    expect(moves(tags, "27.1.0", ["", "-full", "-minimal"])).toEqual([
      "27.1.0-r2=new",
      "27.1.0=new",
      "latest-full=new",
      "27.1-full=new",
      "27.1.0-full=new",
    ]);
    expect(moves({}, "27.1.0")).toEqual([]);
  });
});

interface Job {
  permissions: Record<string, string>;
  if?: string;
  steps: { name?: string; if?: string }[];
}

describe("image-rebuild workflow", () => {
  const text = read(".github/workflows/image-rebuild.yml");
  const workflow = YAML.parse(text);

  it("cannot write to the repository or start a release", () => {
    for (const job of Object.values<Job>(workflow.jobs)) {
      expect(job.permissions.contents ?? "read").toBe("read");
      expect(job.permissions.actions).toBeUndefined();
    }
    expect(text).not.toMatch(
      /create-github-app-token|CI_APP|git (push|commit|tag)|gh (workflow|release (create|edit|delete|upload)|api)|sync-version/,
    );
    expect(read("scripts/image-rebuild.mjs")).not.toMatch(
      /"(push|commit)", "origin"|"workflow", "run"/,
    );
  });

  it("publishes only from main and never in a test run", () => {
    expect(workflow.jobs.gather.if).toContain("refs/heads/main");
    expect(workflow.jobs.publish.if).toContain("refs/heads/main");
    expect(workflow.env.DRY_RUN).toContain("refs/heads/main");
    for (const [name, job] of Object.entries<Job>(workflow.jobs)) {
      expect(JSON.stringify(job).includes("secrets."), name).toBe(
        name === "publish",
      );
    }
    const handOff = workflow.jobs.test.steps.find(
      (step: Job["steps"][number]) =>
        step.name === "Hand the plan to publishing",
    );
    expect(handOff.if).toContain("env.DRY_RUN == 'false'");
  });

  it("leaves stable releases to a person", () => {
    // Stable releases are started by a person: nothing may dispatch one.
    const dir = path.join(root, ".github/workflows");
    for (const file of fs.readdirSync(dir)) {
      const source = fs.readFileSync(path.join(dir, file), "utf8");
      if (!source.includes("workflow run release.yml")) continue;
      expect(file).toBe("beta-schedule.yml");
      expect(source).toContain("-f channel=Beta");
      expect(source).not.toContain("channel=Stable");
    }
    const release = YAML.parse(read(".github/workflows/release.yml"));
    expect(Object.keys(release.on)).toEqual(["workflow_dispatch"]);
  });
});
