#!/usr/bin/env node
/**
 * The parts of the code limits ESLint can't see. The list of old cases
 * (lint-limits.json) stays sorted and names only files that exist, so a
 * deleted file doesn't leave a free pass behind, and TypeScript stays strict.
 * The limits themselves are in eslint-limits.mjs.
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const LIST = "scripts/lint-limits.json";
// phone-frames, the plugin kit and tsconfig.plugin.json stay loose on purpose.
const STRICT = [
  "tsconfig.app.json",
  "tsconfig.node.json",
  "tsconfig.electron.json",
  "e2e/tsconfig.json",
  "e2e/api/tsconfig.json",
  "packages/plugin-sdk/tsconfig.json",
];

/** What is wrong, one sentence each. */
function problems(root = ROOT) {
  const read = (file) =>
    JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  const found = STRICT.filter(
    (file) => read(file).compilerOptions?.strict !== true,
  ).map((file) => `Set "strict": true in ${file} again.`);

  const list = read(LIST);
  const sorted = [...list].sort();
  const misplaced = list.findIndex((entry, i) => entry !== sorted[i]);
  if (misplaced >= 0) {
    found.push(
      `${LIST} is not sorted: "${sorted[misplaced]}" belongs where "${list[misplaced]}" is.`,
    );
  }
  for (const entry of list) {
    const match = /^(.+?) > .+: (\d+)$/.exec(entry);
    if (!match || Number(match[2]) <= 25) {
      found.push(
        `"${entry}" in ${LIST} is not "file > function: number over 25".`,
      );
    } else if (!fs.existsSync(path.join(root, match[1]))) {
      found.push(
        `${match[1]} is gone. Remove the line "${entry}" from ${LIST}.`,
      );
    }
  }
  return found;
}

module.exports = { problems };

if (require.main === module) {
  const found = problems();
  if (found.length) {
    console.error(found.join("\n"));
    process.exit(1);
  }
  console.log("ok  code limits");
}
