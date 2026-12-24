#!/usr/bin/env node
/**
 * Turning a lint or type check off needs a reason, so the next person knows
 * whether it still applies:
 *   // eslint-disable-next-line some-rule -- why it is fine here
 *   // @ts-expect-error why the types are wrong here
 *
 *   node scripts/check-lint-reasons.cjs [file ...]
 *
 * With no files it checks every script git knows about. The frozen plugin kit
 * and generated wasm bindings are left alone.
 */

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const EXTENSIONS = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const SKIPPED = /^packages\/plugin-kit\/|\/wasm\//;
const DIRECTIVE =
  /(?:\/\/|\/\*)\s*(eslint-disable(?:-next-line|-line)?|@ts-(?:ignore|expect-error|nocheck))(?![\w-])/g;

/** Directives with no reason in one source text: [{ line, text }]. */
function scanSource(source) {
  const lines = source.split("\n");
  const problems = [];
  lines.forEach((line, index) => {
    for (const match of line.matchAll(DIRECTIVE)) {
      let rest = line.slice(match.index + match[0].length);
      // A block comment may carry its reason on a later line.
      if (match[0].startsWith("/*")) {
        for (let next = index + 1; !rest.includes("*/"); next++) {
          if (next >= lines.length) break;
          rest += ` ${lines[next].replace(/^\s*\*(?!\/)/, "")}`;
        }
        rest = rest.split("*/")[0];
      }
      const reason = match[1].startsWith("@ts-")
        ? rest.replace(/^[\s:-]+/, "")
        : (rest.split(/\s--\s/)[1] ?? "");
      if (!/\w{2}/.test(reason)) {
        problems.push({ line: index + 1, text: line.trim() });
      }
    }
  });
  return problems;
}

/** Problems in the given files: [{ file, line, text }]. */
function scan(files, root) {
  const problems = [];
  for (const file of files) {
    if (!EXTENSIONS.test(file) || SKIPPED.test(file)) continue;
    const full = path.join(root, file);
    if (!fs.existsSync(full)) continue;
    for (const problem of scanSource(fs.readFileSync(full, "utf8"))) {
      problems.push({ file, ...problem });
    }
  }
  return problems;
}

module.exports = { scan, scanSource };

if (require.main === module) {
  const root = path.resolve(__dirname, "..");
  const args = process.argv.slice(2);
  const files = args.length
    ? args
    : execFileSync(
        "git",
        ["ls-files", "--cached", "--others", "--exclude-standard"],
        { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
      ).split("\n");
  const problems = scan(files, root);
  if (problems.length) {
    console.error(
      "These turn a check off without saying why. Add ` -- reason` to an eslint comment, or the reason after a ts directive:",
    );
    for (const p of problems) {
      console.error(`  ${p.file}:${p.line} ${p.text}`);
    }
    process.exit(1);
  }
  console.log("ok  lint reasons");
}
