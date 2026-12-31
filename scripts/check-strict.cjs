#!/usr/bin/env node
/** TypeScript stays strict everywhere. */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
// phone-frames, the plugin kit and tsconfig.plugin.json stay loose on purpose:
// they compile frozen code or what plugin authors write.
const STRICT = [
  "tsconfig.app.json",
  "tsconfig.node.json",
  "tsconfig.electron.json",
  "e2e/tsconfig.json",
  "e2e/api/tsconfig.json",
  "packages/plugin-sdk/tsconfig.json",
];

/** The configs that are not strict. */
function looseConfigs(root = ROOT) {
  return STRICT.filter((file) => {
    const config = JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
    return config.compilerOptions?.strict !== true;
  });
}

module.exports = { looseConfigs };

if (require.main === module) {
  const loose = looseConfigs();
  if (loose.length) {
    console.error(`Set "strict": true again in ${loose.join(", ")}`);
    process.exit(1);
  }
  console.log("ok  strict types");
}
