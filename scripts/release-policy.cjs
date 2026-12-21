#!/usr/bin/env node
/**
 * Says whether a release run may go ahead, in plain words. The rules live in
 * .github/release-policy.json.
 *
 *   stable --version 27.1.0 --sha <sha> [--patch true] [--override "<reason>"]
 *   beta --version 27.1.0 --actor <login>
 *   schedule
 *   freeze --branch dev-27.1.0 --title "<pull request title>"
 *
 * stable: the first beta is old enough, the newest beta was made from nearly
 * this commit (only fixes since), and nothing open is labelled blocker. A
 * patch skips the beta rules but must be X.Y.(Z+1) on top of the last stable
 * of its line. A version from an older line (26.12.3 after 27.1.0) is a
 * maintenance release and always a patch.
 * beta: a person starts the first beta of a version, never a bot.
 * schedule: the weekly beta goes only when a beta of that version exists,
 * the branch moved since, and CI on the branch head is green.
 * freeze: once a version has a beta, feat: pull requests to its branch fail.
 *
 * Reads GitHub through gh (GH_TOKEN, GITHUB_REPOSITORY), or a JSON file given
 * with --fixture. Writes key=value lines to $GITHUB_OUTPUT and the details to
 * $GITHUB_STEP_SUMMARY when they are set.
 */

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { latestDevBranch, compareSemver } = require("./latest-dev-branch.cjs");

const DAY = 24 * 60 * 60 * 1000;
const STABLE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
const MIN_OVERRIDE = 10;

function loadPolicy(file) {
  const policy = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Number.isInteger(policy.betaDays) || policy.betaDays < 0) {
    throw new Error("release-policy.json needs a whole number betaDays");
  }
  return {
    versions: {},
    maxCommitsAfterBeta: 20,
    fixTypes: ["fix", "chore", "test", "docs", "ci", "build", "revert"],
    blockerLabel: "blocker",
    blockerRepos: [],
    ...policy,
  };
}

function betaDaysFor(policy, version) {
  const days = policy.versions?.[version]?.betaDays;
  return Number.isInteger(days) ? days : policy.betaDays;
}

const lineOf = (version) => version.split(".").slice(0, 2).join(".");

function lineOlder(a, b) {
  const [a1, a2] = a.split(".").map(Number);
  const [b1, b2] = b.split(".").map(Number);
  return a1 < b1 || (a1 === b1 && a2 < b2);
}

/** Published stable versions, newest first. */
function stableVersions(releases) {
  return releases
    .filter((r) => !r.draft && !r.prerelease && STABLE_TAG.test(r.tag))
    .map((r) => r.tag.slice(1))
    .sort((a, b) => compareSemver(b, a));
}

/** Published betas of one version, oldest number first. */
function betaReleases(releases, version) {
  const prefix = `v${version}-beta.`;
  return releases
    .filter((r) => !r.draft && r.tag.startsWith(prefix))
    .map((r) => ({ ...r, number: Number(r.tag.slice(prefix.length)) }))
    .filter((r) => Number.isInteger(r.number) && r.number > 0)
    .sort((a, b) => a.number - b.number);
}

function hasBetaTag(tags, version) {
  const prefix = `v${version}-beta.`;
  return tags.some(
    (tag) =>
      /^\d+$/.test(String(tag).slice(prefix.length)) && tag.startsWith(prefix),
  );
}

/** current, or maintenance when an older line than the newest stable. */
function releaseLine(version, stables) {
  const newest = stables[0];
  if (newest && lineOlder(lineOf(version), lineOf(newest))) {
    return "maintenance";
  }
  return "current";
}

function commitType(subject) {
  const match = /^(\w+)(\([^)]*\))?(!)?:/.exec(subject.trim());
  if (!match) return { type: "", breaking: false };
  return { type: match[1].toLowerCase(), breaking: Boolean(match[3]) };
}

function shortDate(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function blockerLines(blockers) {
  return blockers.map((b) => `${b.repo}#${b.number} ${b.title} (${b.url})`);
}

/**
 * The stable check. Hard problems can't be overridden (they keep version
 * numbers in order); soft ones can, with a written reason.
 */
function decideStable({
  version,
  patch = false,
  override = "",
  policy,
  now,
  releases,
  compareFromBeta,
  compareFromStable,
  blockers = [],
}) {
  const hard = [];
  const soft = [];
  const notes = [];
  let commitsSinceBeta = [];
  const stables = stableVersions(releases);
  const line = releaseLine(version, stables);
  const reason = String(override || "").trim();

  if (stables.includes(version)) {
    hard.push(
      `v${version} is already out and a release never changes. A late fix gets a new patch version.`,
    );
  }

  let isPatch = Boolean(patch);
  if (line === "maintenance") {
    isPatch = true;
    notes.push(
      `${version} is older than the newest stable v${stables[0]}, so this is a maintenance release: patch rules, no beta, latest stays on v${stables[0]}.`,
    );
  }

  if (isPatch) {
    const previous = stables.find((v) => lineOf(v) === lineOf(version));
    const [major, minor, patchNo] = version.split(".").map(Number);
    if (!previous) {
      hard.push(
        `A patch must follow a stable release of ${lineOf(version)}, and there is none yet. Run it as a normal release with betas.`,
      );
    } else {
      const want = previous.split(".").map(Number);
      const expected = `${want[0]}.${want[1]}.${want[2] + 1}`;
      if (major !== want[0] || minor !== want[1] || patchNo !== want[2] + 1) {
        hard.push(
          `A patch after v${previous} must be ${expected}, but this branch is ${version}. Make dev-${expected} from the v${previous} tag.`,
        );
      } else if (!compareFromStable) {
        hard.push(`Could not compare v${previous} with this commit.`);
      } else if (compareFromStable.status === "identical") {
        hard.push(`This branch has nothing that v${previous} does not have.`);
      } else if (compareFromStable.status !== "ahead") {
        hard.push(
          `dev-${version} is not on top of v${previous}. Make the branch from that tag and put only the fix on it.`,
        );
      } else {
        notes.push(
          `Patch on top of v${previous} with ${compareFromStable.commits.length} commit(s). The beta wait is skipped.`,
        );
      }
    }
    if (blockers.length) {
      notes.push(
        `Open blockers (they hold the next monthly release, not a patch): ${blockerLines(blockers).join("; ")}`,
      );
    }
  } else {
    const betas = betaReleases(releases, version);
    const need = betaDaysFor(policy, version);
    if (betas.length === 0) {
      soft.push(
        `${version} has no beta yet. Start beta 1 by hand, then wait ${need} days.`,
      );
    } else {
      const first = betas[0];
      const firstAt = Date.parse(first.publishedAt);
      const days = Math.floor((now - firstAt) / DAY);
      if (!Number.isFinite(firstAt) || days < need) {
        soft.push(
          `The first beta of ${version} came out ${Number.isFinite(days) ? days : "?"} day(s) ago (${Number.isFinite(firstAt) ? shortDate(firstAt) : "unknown"}). It needs ${need} days, so the earliest stable is ${Number.isFinite(firstAt) ? shortDate(firstAt + need * DAY) : "unknown"}.`,
        );
      } else {
        notes.push(`The first beta came out ${days} days ago (needs ${need}).`);
      }

      const latest = betas[betas.length - 1];
      if (!compareFromBeta) {
        soft.push(`Could not compare ${latest.tag} with this commit.`);
      } else if (compareFromBeta.status === "identical") {
        notes.push(`This is exactly the commit ${latest.tag} was made from.`);
      } else if (compareFromBeta.status !== "ahead") {
        soft.push(
          `${latest.tag} is not in this branch's history, so nobody tested this code as a beta. Make a new beta first.`,
        );
      } else {
        commitsSinceBeta = compareFromBeta.commits.filter((c) => !c.merge);
        const notFixes = commitsSinceBeta.filter((c) => {
          const { type, breaking } = commitType(c.subject);
          return breaking || !policy.fixTypes.includes(type);
        });
        if (notFixes.length) {
          soft.push(
            `${notFixes.length} commit(s) since ${latest.tag} are not fixes, so they were never in a beta: ${notFixes.map((c) => c.subject).join("; ")}. Make a new beta first.`,
          );
        }
        if (commitsSinceBeta.length > policy.maxCommitsAfterBeta) {
          soft.push(
            `${commitsSinceBeta.length} commits since ${latest.tag}, more than ${policy.maxCommitsAfterBeta}. Make a new beta first.`,
          );
        }
        notes.push(
          `${commitsSinceBeta.length} commit(s) since ${latest.tag}, listed below.`,
        );
      }
    }

    if (blockers.length) {
      soft.push(`Open blockers: ${blockerLines(blockers).join("; ")}`);
    }
  }

  let ok = hard.length === 0 && soft.length === 0;
  if (hard.length === 0 && soft.length > 0 && reason) {
    if (reason.length < MIN_OVERRIDE) {
      notes.push(
        "The override reason is too short to count. Write a full sentence.",
      );
    } else {
      ok = true;
      notes.push(`Overridden by the person who started this run: ${reason}`);
    }
  }

  return {
    ok,
    line,
    patch: isPatch,
    problems: [...hard, ...soft],
    hard,
    soft,
    notes,
    commitsSinceBeta,
  };
}

/** The beta check inside release.yml. */
function decideBeta({ version, actor, releases, tags }) {
  const stables = stableVersions(releases);
  if (stables.includes(version)) {
    return {
      ok: false,
      problems: [
        `v${version} is already out, so there are no more betas of it.`,
      ],
    };
  }
  if (releaseLine(version, stables) === "maintenance") {
    return {
      ok: false,
      problems: [
        `${version} is a maintenance version (newest stable is v${stables[0]}). Maintenance lines get patches, not betas. Run Stable with patch on.`,
      ],
    };
  }
  const login = String(actor || "");
  if (!hasBetaTag(tags, version) && (!login || login.endsWith("[bot]"))) {
    return {
      ok: false,
      problems: [
        `The first beta of ${version} must be started by a person, not by ${login || "an unknown actor"}.`,
      ],
    };
  }
  return { ok: true, problems: [] };
}

/** The newest dev branch the weekly beta could use, or null. */
function scheduleBranch(branches, releases) {
  const stables = stableVersions(releases);
  try {
    return latestDevBranch(branches, { stable: stables[0] });
  } catch {
    return null;
  }
}

const GREEN = new Set(["success", "skipped", "neutral"]);

/** Whether the weekly schedule starts a beta, and why not when it does not. */
function decideScheduledBeta({
  branch,
  tags,
  releases,
  branchSha,
  latestBetaSha,
  runs,
}) {
  if (!branch) {
    return {
      start: false,
      reason: "No dev branch for a coming release is open.",
    };
  }
  const version = branch.replace(/^dev-/, "");
  if (stableVersions(releases).includes(version)) {
    return { start: false, reason: `v${version} is already out.` };
  }
  if (!hasBetaTag(tags, version)) {
    return {
      start: false,
      reason: `${version} has no beta yet. The first beta of a version is started by hand.`,
    };
  }
  if (branchSha && branchSha === latestBetaSha) {
    return {
      start: false,
      reason: `${branch} has not moved since its last beta.`,
    };
  }
  if (!runs.length) {
    return {
      start: false,
      reason: `No CI ran on ${branch} at ${String(branchSha).slice(0, 8)}.`,
    };
  }
  const running = runs.filter((r) => r.status !== "completed");
  if (running.length) {
    return {
      start: false,
      reason: `CI is still running on ${branch}: ${running.map((r) => r.name).join(", ")}.`,
    };
  }
  const failed = runs.filter((r) => !GREEN.has(r.conclusion));
  if (failed.length) {
    return {
      start: false,
      reason: `CI is not green on ${branch}: ${failed.map((r) => `${r.name} ${r.conclusion}`).join(", ")}.`,
    };
  }
  return { start: true, version, reason: `${branch} moved and CI is green.` };
}

/** Feature freeze for pull requests to a dev branch that has a beta. */
function decideFreeze({ branch, title, tags }) {
  const match = /^dev-(\d+\.\d+\.\d+)$/.exec(String(branch || ""));
  if (!match) return { ok: true, message: "Not a dev branch, no freeze." };
  const version = match[1];
  if (!hasBetaTag(tags, version)) {
    return {
      ok: true,
      message: `${version} has no beta yet, features are still open.`,
    };
  }
  const { type, breaking } = commitType(String(title || ""));
  if (type === "feat" || breaking) {
    return {
      ok: false,
      message: `${branch} is in feature freeze since its first beta. Only fixes go in now. Point this pull request at the next dev branch, or retitle it fix: if it fixes something.`,
    };
  }
  return {
    ok: true,
    message: `${branch} is in feature freeze, and this is not a feature.`,
  };
}

// ---- reading GitHub ----

function ghFacts(repo) {
  const gh = (args) =>
    execFileSync("gh", ["api", ...args], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  const lines = (out) =>
    out
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  return {
    now: () => Date.now(),
    releases: () =>
      lines(
        gh([
          "--paginate",
          `repos/${repo}/releases?per_page=100`,
          "--jq",
          ".[] | {tag: .tag_name, draft, prerelease, publishedAt: .published_at}",
        ]),
      ),
    tags: (prefix) =>
      gh([`repos/${repo}/git/matching-refs/tags/${prefix}`, "--jq", ".[].ref"])
        .split("\n")
        .filter(Boolean)
        .map((ref) => ref.replace(/^refs\/tags\//, "")),
    sha: (ref) => {
      try {
        return gh([`repos/${repo}/commits/${ref}`, "--jq", ".sha"]).trim();
      } catch {
        return "";
      }
    },
    compare: (base, head) => {
      try {
        const out = JSON.parse(
          gh([
            `repos/${repo}/compare/${base}...${head}?per_page=250`,
            "--jq",
            '{status, commits: [.commits[] | {sha, subject: (.commit.message | split("\\n")[0]), merge: ((.parents | length) > 1)}]}',
          ]),
        );
        return out;
      } catch {
        return null;
      }
    },
    blockers: (target, label) =>
      lines(
        gh([
          "-X",
          "GET",
          "search/issues",
          "-f",
          `q=repo:${target} label:${label} state:open`,
          "--jq",
          ".items[] | {number, title, url: .html_url}",
        ]),
      ).map((item) => ({ ...item, repo: target })),
    branches: () =>
      gh([
        "--paginate",
        `repos/${repo}/branches?per_page=100`,
        "--jq",
        ".[].name",
      ])
        .split("\n")
        .filter(Boolean),
    runs: (sha) =>
      lines(
        gh([
          `repos/${repo}/actions/runs?head_sha=${sha}&event=push&per_page=100`,
          "--jq",
          ".workflow_runs[] | {name, status, conclusion}",
        ]),
      ),
  };
}

/** The same questions answered from a JSON file, for tests and dry checks. */
function fixtureFacts(data) {
  return {
    now: () => Date.parse(data.now),
    releases: () => data.releases ?? [],
    tags: (prefix) => (data.tags ?? []).filter((t) => t.startsWith(prefix)),
    sha: (ref) => data.shas?.[ref] ?? "",
    compare: (base, head) => data.compares?.[`${base}...${head}`] ?? null,
    blockers: (target) =>
      (data.blockers?.[target] ?? []).map((b) => ({ ...b, repo: target })),
    branches: () => data.branches ?? [],
    runs: (sha) => data.runs?.[sha] ?? [],
  };
}

// ---- command line ----

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      args._.push(arg);
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      args[arg.slice(2)] = "true";
    } else {
      args[arg.slice(2)] = next;
      i++;
    }
  }
  return args;
}

function writeOutputs(values) {
  const file = process.env.GITHUB_OUTPUT;
  if (!file) return;
  const text = Object.entries(values)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  fs.appendFileSync(file, text + "\n");
}

function writeSummary(text) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) fs.appendFileSync(file, text + "\n");
}

function stableReport(result, version) {
  const lines = [`## Release policy for ${version}`, ""];
  lines.push(result.ok ? "May go stable." : "May not go stable yet.", "");
  for (const p of result.problems) lines.push(`- ${p}`);
  for (const n of result.notes) lines.push(`- ${n}`);
  if (result.commitsSinceBeta.length) {
    lines.push("", "Commits since the newest beta:", "");
    for (const c of result.commitsSinceBeta) {
      lines.push(`- ${c.sha.slice(0, 8)} ${c.subject}`);
    }
  }
  return lines.join("\n");
}

function run(argv, { facts, policy, log = console.log }) {
  const args = parseArgs(argv);
  const command = args._[0];
  const repo = process.env.GITHUB_REPOSITORY || "Termix-SSH/Termix";

  if (command === "stable") {
    const version = args.version;
    if (!/^\d+\.\d+\.\d+$/.test(version || ""))
      throw new Error("--version X.Y.Z is required");
    if (!args.sha) throw new Error("--sha is required");
    const releases = facts.releases();
    const stables = stableVersions(releases);
    const patch = args.patch === "true";
    const line = releaseLine(version, stables);
    const isPatch = patch || line === "maintenance";
    let compareFromBeta = null;
    let compareFromStable = null;
    if (isPatch) {
      const previous = stables.find((v) => lineOf(v) === lineOf(version));
      if (previous) compareFromStable = facts.compare(`v${previous}`, args.sha);
    } else {
      const betas = betaReleases(releases, version);
      if (betas.length)
        compareFromBeta = facts.compare(betas[betas.length - 1].tag, args.sha);
    }
    const blockers = policy.blockerRepos.flatMap((target) =>
      facts.blockers(target, policy.blockerLabel),
    );
    const result = decideStable({
      version,
      patch,
      override: args.override,
      policy,
      now: facts.now(),
      releases,
      compareFromBeta,
      compareFromStable,
      blockers,
    });
    const report = stableReport(result, version);
    log(report);
    writeSummary(report);
    writeOutputs({ line: result.line, patch: String(result.patch) });
    return result.ok ? 0 : 1;
  }

  if (command === "beta") {
    const version = args.version;
    if (!/^\d+\.\d+\.\d+$/.test(version || ""))
      throw new Error("--version X.Y.Z is required");
    const result = decideBeta({
      version,
      actor: args.actor,
      releases: facts.releases(),
      tags: facts.tags(`v${version}-beta.`),
    });
    for (const p of result.problems) log(p);
    if (result.ok) log(`A beta of ${version} may go.`);
    return result.ok ? 0 : 1;
  }

  if (command === "schedule") {
    const releases = facts.releases();
    const branch = scheduleBranch(facts.branches(), releases);
    let result;
    if (!branch) {
      result = decideScheduledBeta({ branch: null });
    } else {
      const version = branch.replace(/^dev-/, "");
      const tags = facts.tags(`v${version}-beta.`);
      const latest = tags
        .map((t) => Number(t.slice(`v${version}-beta.`.length)))
        .filter((n) => Number.isInteger(n) && n > 0)
        .sort((a, b) => b - a)[0];
      const branchSha = facts.sha(branch);
      const latestBetaSha = latest
        ? facts.sha(`v${version}-beta.${latest}`)
        : "";
      result = decideScheduledBeta({
        branch,
        tags,
        releases,
        branchSha,
        latestBetaSha,
        runs: branchSha ? facts.runs(branchSha) : [],
      });
    }
    log(result.reason);
    writeOutputs({
      start: String(result.start),
      branch: result.start ? branch : "",
    });
    return 0;
  }

  if (command === "freeze") {
    const match = /^dev-(\d+\.\d+\.\d+)$/.exec(args.branch || "");
    const tags = match ? facts.tags(`v${match[1]}-beta.`) : [];
    const result = decideFreeze({
      branch: args.branch,
      title: args.title,
      tags,
    });
    log(result.message);
    return result.ok ? 0 : 1;
  }

  throw new Error(
    `unknown command "${command ?? ""}" (stable, beta, schedule, freeze)`,
  );
}

module.exports = {
  betaDaysFor,
  decideBeta,
  decideFreeze,
  decideScheduledBeta,
  decideStable,
  fixtureFacts,
  loadPolicy,
  releaseLine,
  run,
  scheduleBranch,
  stableVersions,
};

if (require.main === module) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const policy = loadPolicy(
      args.policy ||
        path.join(__dirname, "..", ".github", "release-policy.json"),
    );
    const facts = args.fixture
      ? fixtureFacts(JSON.parse(fs.readFileSync(args.fixture, "utf8")))
      : ghFacts(process.env.GITHUB_REPOSITORY || "Termix-SSH/Termix");
    process.exit(run(process.argv.slice(2), { facts, policy }));
  } catch (error) {
    console.error(`release-policy: ${error?.message ?? error}`);
    process.exit(1);
  }
}
