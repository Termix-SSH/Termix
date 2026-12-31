#!/usr/bin/env node
/**
 * Writes the body of a beta release: what to test (the features and fixes
 * since the previous beta, or since the last stable for beta 1), how to send
 * feedback, how to get it and how to go back.
 *
 * node scripts/generate-beta-body.cjs --version 27.1.0-beta.2 \
 *   --branch dev-27.1.0 --sha <head> [--prev <ref>]
 */

const { execFileSync } = require("child_process");

const REPO = "Termix-SSH/Termix";
const MAX_COMMITS = 150;

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      args[argv[i].slice(2)] = true;
    } else {
      args[argv[i].slice(2)] = next;
      i++;
    }
  }
  return args;
}

/** Commit subjects sorted into features, fixes and everything else. */
function groupCommits(subjects) {
  const groups = { features: [], fixes: [], other: [] };
  for (const subject of subjects) {
    const text = subject.trim();
    if (!text) continue;
    const match = /^(\w+)(\([^)]*\))?!?:\s*(.+)$/.exec(text);
    const type = match?.[1].toLowerCase();
    const message = match ? match[3] : text;
    if (type === "feat") groups.features.push(message);
    else if (type === "fix") groups.fixes.push(message);
    else groups.other.push(message);
  }
  return groups;
}

/** "26.11.0-beta.2" reads as "26.11.0 Beta 2". */
function betaTitle(version) {
  const match = /^(.+)-beta\.(\d+)$/.exec(version);
  return match ? `${match[1]} Beta ${match[2]}` : version;
}

function renderBody({ version, branch, sha, prev, subjects, repo = REPO }) {
  const shown = subjects.slice(0, MAX_COMMITS);
  const groups = groupCommits(shown);
  const list = (items) => items.map((item) => `- ${item}`).join("\n");
  const base = version.replace(/-beta\.\d+$/, "");
  const feedback = `https://github.com/${repo}/issues/new?template=beta_feedback.yml&termix-version=${encodeURIComponent(version)}`;

  const test = [];
  if (groups.features.length) {
    test.push(`New since ${prev}. Try these:\n\n${list(groups.features)}`);
  }
  if (groups.fixes.length) {
    test.push(
      `Fixed since ${prev}. Check they stay fixed:\n\n${list(groups.fixes)}`,
    );
  }
  if (!prev) {
    test.push("First beta of this version.");
  } else if (!test.length) {
    test.push(`Nothing new to try since ${prev}.`);
  }
  test.push(
    "Then use it the way you normally do for a few days. That finds more than any list.",
  );
  if (subjects.length > MAX_COMMITS) {
    test.push(`...and ${subjects.length - MAX_COMMITS} more commits.`);
  }

  const other = groups.other.length
    ? `\n<details>\n<summary>Other changes</summary>\n\n${list(groups.other)}\n\n</details>\n`
    : "";
  const diff = prev
    ? `\n[Full diff](https://github.com/${repo}/compare/${prev}...${sha})\n`
    : "";

  return `> [!WARNING]
> This is a beta of Termix ${base}, built from \`${branch}\`. It can have bugs. Back up your data folder before you try it, since a beta can change the database.

## What to test in ${betaTitle(version)}

${test.join("\n\n")}

## Report a problem

[Send beta feedback](${feedback}). Say what happened and what you expected, and attach a diagnostics report (Ctrl+Alt+Shift+D in Termix). If it stops you from using Termix, say so. It then gets the blocker label, and the stable release waits until it is fixed.

## How to get it

Docker: \`ghcr.io/termix-ssh/termix:beta\` follows every beta. \`ghcr.io/termix-ssh/termix:${version}\` stays on this one.

Desktop: download an installer from the files below. A beta desktop app moves on to newer betas by itself.

Going back: switch to the \`latest\` image or a stable installer, and restore your backup if the beta changed the database.
${other}${diff}`;
}

function readSubjects(prev, sha) {
  if (!prev) return [];
  const out = execFileSync(
    "git",
    [
      "log",
      "--no-merges",
      "--format=%s",
      `${prev}..${sha}`,
      "--",
      ".",
      ":!package-lock.json",
    ],
    { encoding: "utf8" },
  );
  return out.split("\n").filter(Boolean);
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.version || !args.branch || !args.sha) {
    console.error(
      "generate-beta-body: --version, --branch and --sha are required",
    );
    process.exit(1);
  }
  const prev = typeof args.prev === "string" ? args.prev : "";
  process.stdout.write(
    renderBody({
      version: args.version,
      branch: args.branch,
      sha: args.sha,
      prev,
      subjects: readSubjects(prev, args.sha),
    }),
  );
}

module.exports = { betaTitle, groupCommits, renderBody };
