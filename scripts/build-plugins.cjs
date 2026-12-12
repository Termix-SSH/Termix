/**
 * Stages local plugin builds in dist/plugins for development and the test
 * suites. Termix ships no plugins, so without --local this only empties
 * dist/plugins.
 *
 * getBundledPluginsDir() in src/backend/plugins/paths.ts resolves
 * dist/backend/backend/plugins -> dist/plugins, which is where this writes.
 *
 * `--local <dir>` (or TERMIX_LOCAL_PLUGINS) points at a folder of plugin
 * repos like ../Plugins. A plugin there whose sources changed since its last
 * build is rebuilt first with this checkout's SDK, so SDK edits apply without
 * publishing, then every built one (has dist/) is copied in. Repos of
 * features built into core are skipped. --profile is still accepted and
 * ignored, for old workflow lines.
 */

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {
  findLocalPluginBuilds,
  rebuildLocalPlugins,
  localSdkBuildCommand,
  copyLocalBuild,
} = require("./lib/bundled-plugins.cjs");

const root = path.resolve(__dirname, "..");
const destination = path.join(root, "dist", "plugins");

function main() {
  const flag = process.argv.indexOf("--local");
  const localArg =
    flag !== -1 ? process.argv[flag + 1] : process.env.TERMIX_LOCAL_PLUGINS;
  const localDir = localArg ? path.resolve(root, localArg) : null;
  const [node, buildArgs] = localSdkBuildCommand();
  rebuildLocalPlugins(localDir, null, (repo, id) => {
    console.log(`building ${id}`);
    execFileSync(node, buildArgs, { cwd: repo, stdio: "inherit" });
  });
  const local = findLocalPluginBuilds(localDir);

  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });
  for (const [id, repo] of local) {
    copyLocalBuild(repo, path.join(destination, id));
    console.log(`copied local build of ${id}`);
  }
  console.log(
    local.size > 0
      ? `Staged ${local.size} local plugin(s): ${[...local.keys()].join(", ")}`
      : "No plugins staged",
  );
}

try {
  main();
} catch (error) {
  console.error(error?.message ?? error);
  process.exit(1);
}
