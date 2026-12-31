/**
 * Stages local plugin builds (a folder of plugin repos like ../Plugins) in
 * dist/plugins for development and the test suites. Termix itself ships no
 * plugins: the image and the desktop app stage nothing.
 *
 * Features built into core (src/backend/features/<id>/) are never staged or
 * built here, even when ../Plugins still has their old repos.
 */

const fs = require("node:fs");
const path = require("node:path");

const ID = /^[a-z0-9][a-z0-9-]*$/;
const CORE_ROOT = path.resolve(__dirname, "..", "..");

/** Ids of the features built into core: folders with a manifest.ts. */
function builtInFeatureIds(root = CORE_ROOT) {
  const dir = path.join(root, "src", "backend", "features");
  if (!fs.existsSync(dir)) return new Set();
  return new Set(
    fs
      .readdirSync(dir, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() &&
          fs.existsSync(path.join(dir, entry.name, "manifest.ts")),
      )
      .map((entry) => entry.name),
  );
}
const LOCAL_FILES = [
  "manifest.json",
  "dist",
  "locales",
  "migrations",
  "README.md",
  "CHANGELOG.md",
];

/**
 * Built plugin repos under dir (each with manifest.json and dist/), by id.
 * Used in development to stage local plugin builds.
 */
function findLocalPluginBuilds(dir, builtIn = builtInFeatureIds()) {
  const builds = new Map();
  if (!dir || !fs.existsSync(dir)) return builds;
  for (const name of fs.readdirSync(dir)) {
    const repo = path.join(dir, name);
    const manifestPath = path.join(repo, "manifest.json");
    if (!fs.existsSync(manifestPath)) continue;
    if (!fs.existsSync(path.join(repo, "dist"))) continue;
    try {
      const { id } = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      if (typeof id === "string" && ID.test(id) && !builtIn.has(id)) {
        builds.set(id, repo);
      }
    } catch {
      // not a plugin repo
    }
  }
  return builds;
}

const BUILD_INPUTS = [
  "src",
  "locales",
  "migrations",
  "manifest.json",
  "package.json",
];

// A build can replace dist while this walks it, so a path can vanish mid scan.
function newestMtime(target) {
  try {
    const stat = fs.statSync(target);
    if (!stat.isDirectory()) return stat.mtimeMs;
    let newest = 0;
    for (const name of fs.readdirSync(target)) {
      newest = Math.max(newest, newestMtime(path.join(target, name)));
    }
    return newest;
  } catch (error) {
    if (error.code === "ENOENT") return 0;
    throw error;
  }
}

/** The SDK CLI in this checkout, which dev builds local plugins with. */
const LOCAL_SDK_CLI = path.join(
  __dirname,
  "..",
  "..",
  "packages",
  "plugin-sdk",
  "cli",
);

/**
 * True when the build is missing, a source is newer than it, or the SDK CLI
 * that builds it changed since (sdkCli, when given).
 */
function isLocalBuildStale(repo, sdkCli) {
  const built = newestMtime(path.join(repo, "dist"));
  if (!built) return true;
  if (sdkCli && newestMtime(sdkCli) > built) return true;
  return BUILD_INPUTS.some(
    (entry) => newestMtime(path.join(repo, entry)) > built,
  );
}

/**
 * The command that builds a plugin repo with this checkout's SDK instead of
 * the published one in its node_modules, so SDK edits apply right away.
 */
function localSdkBuildCommand() {
  return [process.execPath, [path.join(LOCAL_SDK_CLI, "index.mjs"), "build"]];
}

/**
 * Builds each plugin repo whose build is missing or out of date. ids limits
 * it to those plugins; null builds every one.
 */
function rebuildLocalPlugins(dir, ids, run, builtIn = builtInFeatureIds()) {
  const rebuilt = [];
  if (!dir || !fs.existsSync(dir)) return rebuilt;
  for (const name of fs.readdirSync(dir)) {
    const repo = path.join(dir, name);
    const manifestPath = path.join(repo, "manifest.json");
    if (!fs.existsSync(manifestPath)) continue;
    if (!fs.existsSync(path.join(repo, "node_modules"))) continue;
    let id;
    try {
      ({ id } = JSON.parse(fs.readFileSync(manifestPath, "utf8")));
    } catch {
      continue;
    }
    if (builtIn.has(id)) continue;
    if ((ids && !ids.has(id)) || !isLocalBuildStale(repo, LOCAL_SDK_CLI))
      continue;
    run(repo, id);
    rebuilt.push(id);
  }
  return rebuilt;
}

/** Theme CSS files the repo's manifest declares, which ship with it too. */
function localThemeFiles(repo) {
  try {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(repo, "manifest.json"), "utf8"),
    );
    const themes = manifest?.contributes?.themes;
    return Array.isArray(themes)
      ? themes
          .map((theme) => theme?.css)
          .filter((css) => typeof css === "string")
      : [];
  } catch {
    return [];
  }
}

/** Copies a local plugin build into the staging folder. */
function copyLocalBuild(repo, destination) {
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of new Set([...LOCAL_FILES, ...localThemeFiles(repo)])) {
    const from = path.join(repo, entry);
    if (fs.existsSync(from)) {
      fs.cpSync(from, path.join(destination, entry), { recursive: true });
    }
  }
}

module.exports = {
  builtInFeatureIds,
  findLocalPluginBuilds,
  isLocalBuildStale,
  localSdkBuildCommand,
  rebuildLocalPlugins,
  copyLocalBuild,
};
