#!/usr/bin/env node
/**
 * Browser APIs that only exist in a secure context.
 *
 * Over plain http on any address but localhost, crypto.subtle,
 * crypto.randomUUID and navigator.clipboard are undefined, so a bare call
 * throws and the feature dies. Fails when UI code uses one of them without a
 * check for it close by (optional chaining, typeof, an if on it or
 * isSecureContext) or a `secure-context-ok` comment saying why it is fine.
 *
 *   node scripts/check-secure-context.cjs [--json] [file or folder ...]
 *
 * With no paths it checks src/ui and the SDK's frontend entry. --json prints
 * the problems as JSON and always exits 0 (the Lab runs it on plugins).
 */

const fs = require("node:fs");
const path = require("node:path");

const APIS = [
  {
    name: "crypto.subtle",
    re: /\bcrypto\s*(\?\.|\.)\s*subtle\b/g,
    has: /["']subtle["']\s+in\s+(\w+\.)*crypto\b/,
  },
  {
    name: "crypto.randomUUID",
    re: /\bcrypto\s*(\?\.|\.)\s*randomUUID\b/g,
    has: /["']randomUUID["']\s+in\s+(\w+\.)*crypto\b/,
  },
  {
    name: "navigator.clipboard",
    re: /\bnavigator\s*(\?\.|\.)\s*clipboard\b/g,
    has: /["']clipboard["']\s+in\s+(\w+\.)*navigator\b/,
  },
];
/** How far back a check still counts for a use. */
const GUARD_LINES = 15;
const EXTENSIONS = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "tests",
  "__tests__",
  "__fixtures__",
  "coverage",
]);
const OK_COMMENT = "secure-context-ok";

/** Whether the text right around a match is a test of the API, not a use. */
function isCheck(line, start, end) {
  const before = line.slice(0, start);
  const after = line.slice(end);
  if (/(typeof\s+|!\s*)(\w+\.)*$/.test(before)) return true;
  return /^\s*(\?\.|&&|\|\||\)|\?(?!\.)|[!=]==?|;|,|$)/.test(after);
}

function stripComment(line) {
  const trimmed = line.trim();
  if (
    trimmed.startsWith("//") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("/*")
  ) {
    return "";
  }
  return line;
}

/** Unguarded uses in one source text: [{ line, api, text }]. */
function scanSource(source) {
  const lines = source.split("\n");
  const checks = new Map(APIS.map((a) => [a.name, []]));
  const secureChecks = [];
  const problems = [];
  lines.forEach((raw, index) => {
    const line = stripComment(raw);
    if (!line) return;
    if (/\bisSecureContext\b/.test(line)) secureChecks.push(index);
    for (const api of APIS) {
      if (api.has.test(line)) checks.get(api.name).push(index);
      api.re.lastIndex = 0;
      let match;
      while ((match = api.re.exec(line))) {
        const end = match.index + match[0].length;
        // Prettier puts a long chain's call on the next line.
        const rest = line.slice(end);
        const tail = rest.trim() ? rest : (lines[index + 1] ?? "").trim();
        if (isCheck(line.slice(0, end) + tail, match.index, end)) {
          checks.get(api.name).push(index);
          continue;
        }
        const near = (list) =>
          list.some((at) => at <= index && index - at <= GUARD_LINES);
        if (near(checks.get(api.name)) || near(secureChecks)) continue;
        const previous = lines[index - 1] ?? "";
        if (raw.includes(OK_COMMENT) || previous.includes(OK_COMMENT)) {
          continue;
        }
        problems.push({ line: index + 1, api: api.name, text: raw.trim() });
      }
    }
  });
  return problems;
}

function collect(target, out) {
  if (!fs.existsSync(target)) return;
  const stat = fs.statSync(target);
  if (stat.isFile()) {
    if (EXTENSIONS.test(target) && !/\.test\.[jt]sx?$/.test(target)) {
      out.push(target);
    }
    return;
  }
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
    collect(path.join(target, entry.name), out);
  }
}

/** Problems under the given files and folders: [{ file, line, api, text }]. */
function scan(targets) {
  const files = [];
  for (const target of targets) collect(target, files);
  const problems = [];
  for (const file of files.sort()) {
    for (const p of scanSource(fs.readFileSync(file, "utf8"))) {
      problems.push({ file, ...p });
    }
  }
  return problems;
}

module.exports = { scan, scanSource, APIS };

if (require.main === module) {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const core = path.resolve(__dirname, "..");
  const paths = args.filter((a) => a !== "--json");
  const targets = paths.length
    ? paths.map((p) => path.resolve(p))
    : [
        path.join(core, "src", "ui"),
        path.join(core, "packages", "plugin-sdk", "src", "frontend.ts"),
      ];
  const problems = scan(targets);
  if (json) {
    console.log(JSON.stringify(problems, null, 2));
    process.exit(0);
  }
  if (problems.length) {
    console.error(
      "These browser APIs are missing over plain http. Check for them first or use the helpers in src/ui/lib (createId, copyToClipboard):",
    );
    for (const p of problems) {
      console.error(
        `  ${path.relative(core, p.file)}:${p.line} ${p.api}: ${p.text}`,
      );
    }
    process.exit(1);
  }
  console.log("ok  secure context APIs");
}
