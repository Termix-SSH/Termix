import { describe, expect, it } from "vitest";
import { createRequire } from "module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const {
  betaDaysFor,
  decideFreeze,
  fixtureFacts,
  loadPolicy,
  run,
} = require("./release-policy.cjs");
const { nextBeta, latestBetaTag } = require("./beta-version.cjs");
const { floatingTags, dockerTags } = require("./docker-tags.cjs");
const { expectedAssets } = require("./release-assets.cjs");
const { latestDevBranch } = require("./latest-dev-branch.cjs");
const { renderBody } = require("./generate-beta-body.cjs");
const { buildBody } = require("./generate-release-body.cjs");

const root = path.resolve(__dirname, "..");
const policy = loadPolicy(path.join(root, ".github", "release-policy.json"));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Data = Record<string, any>;

const release = (tag: string, publishedAt: string, prerelease = false) => ({
  tag,
  draft: false,
  prerelease,
  publishedAt,
});

const commit = (sha: string, subject: string) => ({
  sha,
  subject,
  merge: false,
});

/** 27.1.0 in beta since Dec 20, with 26.12.1 the newest stable. */
function base(): Data {
  return {
    now: "2027-01-20T16:00:00Z",
    releases: [
      release("v26.12.1", "2026-12-10T15:00:00Z"),
      release("v27.1.0-beta.1", "2026-12-20T15:00:00Z", true),
      release("v27.1.0-beta.2", "2026-12-29T15:00:00Z", true),
      release("v27.1.0-beta.3", "2027-01-13T15:00:00Z", true),
      release("sdk-v2.14.0", "2027-01-02T15:00:00Z"),
    ],
    tags: ["v26.12.1", "v27.1.0-beta.1", "v27.1.0-beta.2", "v27.1.0-beta.3"],
    shas: {
      "dev-27.1.0": "head27",
      "v27.1.0-beta.3": "beta3",
    },
    compares: {
      "v27.1.0-beta.3...head27": {
        status: "ahead",
        commits: [
          commit("a1", "fix: keep the sidebar width"),
          commit("a2", "chore: update translations"),
        ],
      },
    },
    blockers: {},
    branches: ["main", "dev-26.12.2", "dev-27.1.0"],
    runs: {
      head27: [
        { name: "Hostile plugins", status: "completed", conclusion: "success" },
        { name: "Budgets", status: "completed", conclusion: "skipped" },
      ],
    },
  };
}

function check(data: Data, argv: string[]) {
  const lines: string[] = [];
  const code = run(argv, {
    facts: fixtureFacts(data),
    policy,
    log: (line: string) => lines.push(line),
  });
  return { code, text: lines.join("\n") };
}

describe("release policy file", () => {
  it("waits 7 days by default and 28 for 27.1.0", () => {
    expect(betaDaysFor(policy, "27.2.0")).toBe(7);
    expect(betaDaysFor(policy, "27.1.0")).toBe(28);
    expect(policy.blockerRepos).toEqual([
      "Termix-SSH/Termix",
      "Termix-SSH/Mobile",
    ]);
  });
});

describe("1. first beta", () => {
  it("goes when a person starts it and never when a bot does", () => {
    const data = base();
    data.releases = data.releases.filter((r: Data) => !r.tag.includes("beta"));
    data.tags = ["v26.12.1"];

    expect(
      check(data, ["beta", "--version", "27.1.0", "--actor", "LukeGus"]),
    ).toMatchObject({ code: 0 });
    const bot = check(data, [
      "beta",
      "--version",
      "27.1.0",
      "--actor",
      "github-actions[bot]",
    ]);
    expect(bot.code).toBe(1);
    expect(bot.text).toContain("must be started by a person");

    expect(nextBeta("27.1.0", data.tags)).toBe("27.1.0-beta.1");
    expect(floatingTags("Beta")).toEqual(["beta", "beta-full", "beta-minimal"]);
    expect(expectedAssets("beta")).toContain("beta.yml");
    expect(expectedAssets("beta")).not.toContain("latest.yml");
    const body = renderBody({
      version: "27.1.0-beta.1",
      branch: "dev-27.1.0",
      sha: "head27",
      prev: "v26.12.1",
      subjects: ["feat: hosts table", "fix: login loop"],
    });
    expect(body).toContain("Try these:\n\n- hosts table");
    expect(body).not.toMatch(/plugin/i);
  });

  it("the schedule never makes the first beta", () => {
    const data = base();
    data.releases = data.releases.filter((r: Data) => !r.tag.includes("beta"));
    data.tags = ["v26.12.1"];
    const out = check(data, ["schedule"]);
    expect(out.code).toBe(0);
    expect(out.text).toContain("started by hand");
  });
});

describe("2. weekly beta", () => {
  it("starts when a beta exists, the branch moved and CI is green", () => {
    const out = check(base(), ["schedule"]);
    expect(out.text).toBe("dev-27.1.0 moved and CI is green.");
    expect(nextBeta("27.1.0", base().tags)).toBe("27.1.0-beta.4");
    expect(latestBetaTag("27.1.0", base().tags)).toBe("v27.1.0-beta.3");
  });

  it("waits when the branch has not moved", () => {
    const data = base();
    data.shas["dev-27.1.0"] = "beta3";
    data.runs.beta3 = data.runs.head27;
    expect(check(data, ["schedule"]).text).toContain("has not moved");
  });

  it("waits when CI failed, is running or never ran", () => {
    const red = base();
    red.runs.head27[0].conclusion = "failure";
    expect(check(red, ["schedule"]).text).toContain(
      "CI is not green on dev-27.1.0: Hostile plugins failure",
    );

    const running = base();
    running.runs.head27[1] = {
      name: "Budgets",
      status: "in_progress",
      conclusion: null,
    };
    expect(check(running, ["schedule"]).text).toContain("still running");

    const none = base();
    none.runs = {};
    expect(check(none, ["schedule"]).text).toContain("No CI ran");
  });

  it("a beta run started by the bot is fine once beta 1 exists", () => {
    expect(
      check(base(), [
        "beta",
        "--version",
        "27.1.0",
        "--actor",
        "github-actions[bot]",
      ]).code,
    ).toBe(0);
  });
});

describe("3. stable too early", () => {
  it("refuses with the earliest date", () => {
    const data = base();
    data.now = "2027-01-05T16:00:00Z";
    const out = check(data, [
      "stable",
      "--version",
      "27.1.0",
      "--sha",
      "head27",
    ]);
    expect(out.code).toBe(1);
    expect(out.text).toContain("May not go stable yet.");
    expect(out.text).toContain("It needs 28 days");
    expect(out.text).toContain("earliest stable is 2027-01-17");
  });

  it("refuses a version with no beta at all", () => {
    const data = base();
    data.releases = data.releases.filter((r: Data) => !r.tag.includes("beta"));
    const out = check(data, [
      "stable",
      "--version",
      "27.1.0",
      "--sha",
      "head27",
    ]);
    expect(out.code).toBe(1);
    expect(out.text).toContain("has no beta yet");
  });

  it("refuses features that landed after the newest beta", () => {
    const data = base();
    data.compares["v27.1.0-beta.3...head27"].commits.push(
      commit("a3", "feat: a new card"),
    );
    const out = check(data, [
      "stable",
      "--version",
      "27.1.0",
      "--sha",
      "head27",
    ]);
    expect(out.code).toBe(1);
    expect(out.text).toContain("feat: a new card");
    expect(out.text).toContain("Make a new beta first");
  });
});

describe("4. stable with a blocker", () => {
  it("refuses and names the blocker in either repo", () => {
    const data = base();
    data.blockers["Termix-SSH/Mobile"] = [
      { number: 301, title: "Login loops", url: "https://x/301" },
    ];
    const out = check(data, [
      "stable",
      "--version",
      "27.1.0",
      "--sha",
      "head27",
    ]);
    expect(out.code).toBe(1);
    expect(out.text).toContain("Termix-SSH/Mobile#301 Login loops");
  });

  it("goes with a written override reason, but not a two word one", () => {
    const data = base();
    data.blockers["Termix-SSH/Termix"] = [
      { number: 9, title: "Old report", url: "https://x/9" },
    ];
    const argv = ["stable", "--version", "27.1.0", "--sha", "head27"];
    expect(check(data, [...argv, "--override", "ok then"]).code).toBe(1);
    const out = check(data, [
      ...argv,
      "--override",
      "Issue 9 only affects a setup nobody runs, fix follows in 27.1.1",
    ]);
    expect(out.code).toBe(0);
    expect(out.text).toContain("Overridden by the person who started this run");
  });
});

describe("5. stable fine", () => {
  it("goes, lists the commits since the beta and stays on the current line", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "release-policy-"));
    const outputs = path.join(dir, "out");
    const summary = path.join(dir, "summary");
    const fixture = path.join(dir, "fixture.json");
    fs.writeFileSync(fixture, JSON.stringify(base()));
    const text = execFileSync(
      process.execPath,
      [
        path.join(root, "scripts", "release-policy.cjs"),
        "stable",
        "--version",
        "27.1.0",
        "--sha",
        "head27",
        "--patch",
        "false",
        "--fixture",
        fixture,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          GITHUB_OUTPUT: outputs,
          GITHUB_STEP_SUMMARY: summary,
        },
      },
    );
    expect(text).toContain("May go stable.");
    expect(text).toContain("a1 fix: keep the sidebar width");
    expect(fs.readFileSync(outputs, "utf8")).toBe(
      "line=current\npatch=false\n",
    );
    expect(fs.readFileSync(summary, "utf8")).toContain(
      "Commits since the newest beta",
    );

    expect(
      dockerTags({
        version: "27.1.0",
        buildType: "Production",
        floating: false,
      }),
    ).toEqual(["27.1.0", "27.1.0-full", "27.1.0-minimal"]);
    expect(floatingTags("Production", "27.1.0")).toContain("latest");
    expect(floatingTags("Production", "27.1.0")).toContain("27.1");
    expect(expectedAssets("stable")).toContain("latest.yml");
    const body = buildBody({
      version: "27.1.0",
      mobileVersion: "2.2.0",
      mobileTag: "v2.2.0",
      changelog: "# Changelog\n\n## 27.1.0\n\n### Added\n\n- One small core\n",
    });
    expect(body).toContain("- One small core");
    expect(body).not.toMatch(new RegExp("[\\u00b7\\u2013\\u2014]"));
  });

  it("refuses a version that is already out", () => {
    const data = base();
    data.releases.push(release("v27.1.0", "2027-01-19T15:00:00Z"));
    const out = check(data, [
      "stable",
      "--version",
      "27.1.0",
      "--sha",
      "head27",
    ]);
    expect(out.code).toBe(1);
    expect(out.text).toContain("already out");
  });
});

/** 27.1.0 is out; 27.1.1 carries one fix. */
function afterRelease(): Data {
  const data = base();
  data.releases.push(release("v27.1.0", "2027-01-19T15:00:00Z"));
  data.tags.push("v27.1.0");
  data.compares = {
    "v27.1.0...head271": {
      status: "ahead",
      commits: [commit("f1", "fix: stop a crash on login")],
    },
    "v26.12.1...head2612": {
      status: "ahead",
      commits: [commit("f2", "fix: tighten a file check")],
    },
  };
  return data;
}

describe("6. patch", () => {
  it("skips the beta wait and blockers when it is X.Y.Z+1 on top of the last stable", () => {
    const data = afterRelease();
    data.blockers["Termix-SSH/Termix"] = [
      { number: 5, title: "27.2 beta bug", url: "https://x/5" },
    ];
    const out = check(data, [
      "stable",
      "--version",
      "27.1.1",
      "--sha",
      "head271",
      "--patch",
      "true",
    ]);
    expect(out.code).toBe(0);
    expect(out.text).toContain("Patch on top of v27.1.0");
    expect(out.text).toContain("27.2 beta bug");
  });

  it("refuses a patch with the wrong number or not on top of the stable", () => {
    const wrong = check(afterRelease(), [
      "stable",
      "--version",
      "27.1.2",
      "--sha",
      "head271",
      "--patch",
      "true",
    ]);
    expect(wrong.code).toBe(1);
    expect(wrong.text).toContain("must be 27.1.1");

    const off = afterRelease();
    off.compares["v27.1.0...head271"].status = "diverged";
    const offTop = check(off, [
      "stable",
      "--version",
      "27.1.1",
      "--sha",
      "head271",
      "--patch",
      "true",
      "--override",
      "This reason is long enough but cannot help",
    ]);
    expect(offTop.code).toBe(1);
    expect(offTop.text).toContain("not on top of v27.1.0");
  });

  it("refuses a patch of a line that has no stable yet", () => {
    const out = check(base(), [
      "stable",
      "--version",
      "27.1.0",
      "--sha",
      "head27",
      "--patch",
      "true",
    ]);
    expect(out.code).toBe(1);
    expect(out.text).toContain("there is none yet");
  });
});

describe("7. maintenance", () => {
  it("26.12.2 after 27.1.0 is a patch that never takes latest", () => {
    const data = afterRelease();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "release-policy-"));
    const outputs = path.join(dir, "out");
    const prev = process.env.GITHUB_OUTPUT;
    process.env.GITHUB_OUTPUT = outputs;
    try {
      const out = check(data, [
        "stable",
        "--version",
        "26.12.2",
        "--sha",
        "head2612",
      ]);
      expect(out.code).toBe(0);
      expect(out.text).toContain("maintenance release");
    } finally {
      if (prev === undefined) delete process.env.GITHUB_OUTPUT;
      else process.env.GITHUB_OUTPUT = prev;
    }
    expect(fs.readFileSync(outputs, "utf8")).toBe(
      "line=maintenance\npatch=true\n",
    );

    expect(floatingTags("Maintenance", "26.12.2")).toEqual([
      "26.12",
      "26.12-full",
      "26.12-minimal",
    ]);
    expect(floatingTags("Maintenance", "26.12.2")).not.toContain("latest");
  });

  it("gets no betas, and the schedule and dev branch pickers skip it", () => {
    const data = afterRelease();
    data.branches = ["main", "dev-26.12.2"];
    expect(
      check(data, ["beta", "--version", "26.12.2", "--actor", "LukeGus"]).text,
    ).toContain("Maintenance lines get patches, not betas");
    expect(check(data, ["schedule"]).text).toContain("No dev branch");
    expect(
      latestDevBranch(["dev-26.12.2", "dev-27.2.0"], { stable: "27.1.0" }),
    ).toBe("dev-27.2.0");
  });

  it("must still follow the last stable of its own line", () => {
    const out = check(afterRelease(), [
      "stable",
      "--version",
      "26.12.3",
      "--sha",
      "head2612",
    ]);
    expect(out.code).toBe(1);
    expect(out.text).toContain("must be 26.12.2");
  });
});

describe("feature freeze", () => {
  const tags = ["v27.1.0-beta.1"];

  it("fails feat: pull requests once the version has a beta", () => {
    const out = decideFreeze({
      branch: "dev-27.1.0",
      title: "feat: tabs",
      tags,
    });
    expect(out.ok).toBe(false);
    expect(out.message).toContain("Only fixes go in now");
    expect(
      decideFreeze({ branch: "dev-27.1.0", title: "refactor!: drop x", tags })
        .ok,
    ).toBe(false);
  });

  it("lets fixes in, and features before the first beta", () => {
    expect(
      decideFreeze({ branch: "dev-27.1.0", title: "fix: tabs", tags }).ok,
    ).toBe(true);
    expect(
      decideFreeze({ branch: "dev-27.2.0", title: "feat: tabs", tags }).ok,
    ).toBe(true);
    expect(decideFreeze({ branch: "main", title: "feat: tabs", tags }).ok).toBe(
      true,
    );
  });

  it("reads the tags through the command", () => {
    const data = base();
    expect(
      check(data, ["freeze", "--branch", "dev-27.1.0", "--title", "feat: x"])
        .code,
    ).toBe(1);
  });
});

describe("workflows", () => {
  const workflow = (name: string) =>
    fs.readFileSync(path.join(root, ".github", "workflows", name), "utf8");

  it("runs the policy first on the stable path and keeps the gates", () => {
    const text = workflow("release.yml");
    const prep = text.slice(
      text.indexOf("  prep:"),
      text.indexOf("  translate:"),
    );
    expect(prep.indexOf("release-policy.cjs stable")).toBeGreaterThan(-1);
    expect(prep.indexOf("release-policy.cjs stable")).toBeLessThan(
      prep.indexOf("Resolve versions"),
    );
    expect(prep).toContain("release-policy.cjs beta");
    expect(text).toContain(
      "Termix-Registry/.github/workflows/release-gate.yml@main",
    );
    expect(text).toContain("lab-override");
    expect(text).not.toMatch(/plugin|profile|tier/i);
    expect(text).not.toContain("GITHUB_EVENT_NAME");
  });

  it("keeps maintenance releases off main, latest and the stores", () => {
    const text = workflow("release.yml");
    for (const job of [
      "sync-main",
      "flatpak-deploy",
      "electron-submit",
      "cask-commit-back",
      "prune-betas",
      "docs-merge",
      "docs-refresh",
    ]) {
      const start = text.indexOf(`\n  ${job}:\n`);
      const block = text.slice(
        start,
        text.indexOf("\n    steps:", start) + 1 || undefined,
      );
      expect(block, job).toContain("needs.prep.outputs.line == 'current'");
    }
    expect(text).toContain('if [ "$LINE" = "maintenance" ]');
    expect(text).toContain('[ "$LINE" = "current" ]; then LATEST=true');
    expect(text).toContain("'Maintenance'");
  });

  it("lets the schedule start only what the policy allows, weekly", () => {
    const text = workflow("beta-schedule.yml");
    expect(text).toContain('cron: "0 15 * * 2"');
    expect(text).toContain("release-policy.cjs schedule");
    expect(text).toContain("steps.check.outputs.start == 'true'");
    expect(text).not.toContain("latest-dev-branch");
  });
});
