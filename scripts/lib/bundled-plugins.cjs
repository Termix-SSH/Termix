/**
 * Reads docker/bundled-plugins.json: which plugins ship in the image and
 * where each comes from.
 *
 *   { "id": "x", "source": "tmxplug", "url": "...", "sha256": "..." }
 *   { "id": "x", "source": "tmxplug", "path": "...", "sha256": "..." }
 *
 * A tmxplug entry is pinned by sha256 in this file, which is reviewed like
 * any other change, so the build does not need the registry signature.
 *
 * An entry can also carry "onboarding": { "recommended": true | "desktop",
 * "consent": true, "enabledByEnv": ["NAME"] }. The first-run plugin picker
 * keeps recommended plugins by default ("desktop" only in the desktop app),
 * and shows consent ones (like telemetry) in their own opt-in section.
 * enabledByEnv counts the plugin as recommended when any of those
 * environment variables is set, for a server configured before first boot.
 * Plugins without it start unchecked.
 *
 * "tier" says which image profile ships the plugin: "minimal" (only what the
 * app cannot start without, the default look), "standard" (the default image)
 * or "full" (everything else). A profile includes its own tier and every
 * smaller one. A plugin with no tier counts as "full".
 *
 * "defaultLook": true marks the plugin whose layout (and that layout's
 * theme) a fresh install shows. Core finds the default look this way, so it
 * never names a plugin. Such a plugin always starts enabled and cannot be
 * uninstalled, only swapped for another look.
 *
 * Features built into core (src/backend/features/<id>/) are never pinned,
 * staged or built here, even when the registry or ../Plugins still has them.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const semver = require("semver");

const ID = /^[a-z0-9][a-z0-9-]*$/;
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;
const ONBOARDING_KEYS = new Set(["recommended", "consent", "enabledByEnv"]);
const SHA256 = /^[0-9a-f]{64}$/;
const PROFILES = ["minimal", "standard", "full"];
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
/** Stages no plugin, for an image that gets its plugins mounted (CI budgets). */
const EMPTY_PROFILE = "none";
const DEFAULT_PROFILE = "standard";

function parseOnboarding(value, id, problems) {
  if (value === undefined) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    problems.push(`${id} has an onboarding field that is not an object`);
    return null;
  }
  for (const key of Object.keys(value)) {
    if (!ONBOARDING_KEYS.has(key)) {
      problems.push(`${id} has an unknown onboarding field "${key}"`);
      return null;
    }
  }
  const { recommended = false, consent = false } = value;
  if (
    recommended !== true &&
    recommended !== false &&
    recommended !== "desktop"
  ) {
    problems.push(
      `${id} onboarding.recommended must be true, false or "desktop"`,
    );
    return null;
  }
  if (typeof consent !== "boolean") {
    problems.push(`${id} onboarding.consent must be a boolean`);
    return null;
  }
  const { enabledByEnv } = value;
  if (enabledByEnv === undefined) return { recommended, consent };
  if (
    !Array.isArray(enabledByEnv) ||
    enabledByEnv.length === 0 ||
    !enabledByEnv.every(
      (name) => typeof name === "string" && ENV_NAME.test(name),
    )
  ) {
    problems.push(
      `${id} onboarding.enabledByEnv must be a list of environment variable names`,
    );
    return null;
  }
  return { recommended, consent, enabledByEnv };
}

function parseBundledPlugins(raw) {
  const problems = [];
  const list = raw && Array.isArray(raw.plugins) ? raw.plugins : null;
  if (!list) {
    return {
      plugins: [],
      problems: ['bundled-plugins.json needs a "plugins" array'],
    };
  }

  const seen = new Set();
  const plugins = [];
  for (const [index, entry] of list.entries()) {
    const where = `plugins[${index}]`;
    if (!entry || typeof entry.id !== "string" || !ID.test(entry.id)) {
      problems.push(`${where} needs a valid id`);
      continue;
    }
    if (seen.has(entry.id)) {
      problems.push(`${entry.id} is listed twice`);
      continue;
    }
    seen.add(entry.id);

    if (entry.source === "tmxplug") {
      const hasUrl =
        typeof entry.url === "string" && entry.url.startsWith("https://");
      const hasPath = typeof entry.path === "string" && entry.path.length > 0;
      if (hasUrl === hasPath) {
        problems.push(
          `${entry.id} needs exactly one of an https url or a path`,
        );
        continue;
      }
      if (typeof entry.sha256 !== "string" || !SHA256.test(entry.sha256)) {
        problems.push(`${entry.id} needs a lowercase hex sha256`);
        continue;
      }
      const before = problems.length;
      const onboarding = parseOnboarding(entry.onboarding, entry.id, problems);
      if (
        entry.defaultLook !== undefined &&
        typeof entry.defaultLook !== "boolean"
      ) {
        problems.push(`${entry.id} defaultLook must be a boolean`);
      }
      if (entry.tier !== undefined && !PROFILES.includes(entry.tier)) {
        problems.push(`${entry.id} tier must be one of ${PROFILES.join(", ")}`);
      }
      if (problems.length > before) continue;
      plugins.push({
        id: entry.id,
        source: "tmxplug",
        url: hasUrl ? entry.url : null,
        path: hasPath ? entry.path : null,
        sha256: entry.sha256,
        onboarding,
        defaultLook: entry.defaultLook === true,
        tier: entry.tier ?? "full",
      });
    } else {
      problems.push(`${entry.id} has an unknown source "${entry.source}"`);
    }
  }

  return { plugins, problems };
}

function loadBundledPlugins(root) {
  const configPath = path.join(root, "docker", "bundled-plugins.json");
  const raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const { plugins, problems } = parseBundledPlugins(raw);
  if (problems.length > 0) {
    throw new Error(`docker/bundled-plugins.json:\n  ${problems.join("\n  ")}`);
  }
  return plugins;
}

/**
 * docker/plugin-tiers.json: tier and onboarding for official plugins that are
 * not pinned yet, used the first time `--all` pins them.
 */
function parsePluginTiers(raw) {
  const problems = [];
  const tiers = {};
  const map = raw?.plugins;
  if (!map || typeof map !== "object" || Array.isArray(map)) {
    return { tiers, problems: ['plugin-tiers.json needs a "plugins" object'] };
  }
  for (const [id, entry] of Object.entries(map)) {
    if (!ID.test(id) || !entry || typeof entry !== "object") {
      problems.push(`${id} needs an object`);
      continue;
    }
    if (!PROFILES.includes(entry.tier)) {
      problems.push(`${id} tier must be one of ${PROFILES.join(", ")}`);
      continue;
    }
    const before = problems.length;
    const onboarding = parseOnboarding(entry.onboarding, id, problems);
    if (problems.length > before) continue;
    tiers[id] = { tier: entry.tier, ...(onboarding ? { onboarding } : {}) };
  }
  return { tiers, problems };
}

function loadPluginTiers(root) {
  const file = path.join(root, "docker", "plugin-tiers.json");
  if (!fs.existsSync(file)) return {};
  const { tiers, problems } = parsePluginTiers(
    JSON.parse(fs.readFileSync(file, "utf8")),
  );
  if (problems.length > 0) {
    throw new Error(`docker/plugin-tiers.json:\n  ${problems.join("\n  ")}`);
  }
  return tiers;
}

/** Refuses an artifact whose bytes are not the ones the config pinned. */
function checkSha256(buffer, expected, id) {
  const actual = crypto.createHash("sha256").update(buffer).digest("hex");
  if (actual !== expected) {
    throw new Error(
      `${id}: sha256 is ${actual}, bundled-plugins.json pins ${expected}`,
    );
  }
}

/**
 * The .tmxplug bytes for an entry: a local path, or a download cached by
 * sha256 so rebuilds do not fetch it again.
 */
async function fetchArtifact(entry, root, fetchImpl = fetch) {
  if (entry.path) {
    const buffer = fs.readFileSync(path.resolve(root, entry.path));
    checkSha256(buffer, entry.sha256, entry.id);
    return buffer;
  }

  const cacheDir = path.join(
    root,
    "node_modules",
    ".cache",
    "termix-bundled-plugins",
  );
  const cached = path.join(cacheDir, `${entry.sha256}.tmxplug`);
  if (fs.existsSync(cached)) {
    const buffer = fs.readFileSync(cached);
    checkSha256(buffer, entry.sha256, entry.id);
    return buffer;
  }

  const response = await fetchImpl(entry.url);
  if (!response.ok) {
    throw new Error(`${entry.id}: download failed with ${response.status}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  checkSha256(buffer, entry.sha256, entry.id);
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(cached, buffer);
  return buffer;
}

/** Unpacks a checked .tmxplug into outDir and confirms its manifest id. */
async function extractArtifact(buffer, outDir, id) {
  const tar = require("tar");

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  await tar.extract({
    input: buffer,
    cwd: outDir,
    strict: true,
    filter: (_p, entry) => entry.type === "File" || entry.type === "Directory",
  });

  const manifestPath = path.join(outDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`${id}: the .tmxplug has no manifest.json`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (manifest.id !== id) {
    throw new Error(`${id}: the .tmxplug is for "${manifest.id}"`);
  }
}

/**
 * What dist/plugins/bundled-index.json holds: the onboarding defaults of each
 * staged plugin, read by the backend when it seeds a fresh install, plus the
 * profile and every pin it ships, so an existing install can fetch a shipped
 * plugin it finds missing.
 */
function buildBundledIndex(plugins, stagedIds, profile = DEFAULT_PROFILE) {
  const staged = new Set(stagedIds);
  const out = {};
  const catalog = {};
  for (const plugin of plugins) {
    const version = /-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.tmxplug$/.exec(
      plugin.url ?? plugin.path ?? "",
    )?.[1];
    catalog[plugin.id] = {
      tier: plugin.tier ?? "full",
      ...(version ? { version } : {}),
    };
    if (!staged.has(plugin.id)) continue;
    if (!plugin.onboarding && !plugin.defaultLook) continue;
    out[plugin.id] = {
      ...(plugin.onboarding ? { onboarding: plugin.onboarding } : {}),
      ...(plugin.defaultLook ? { defaultLook: true } : {}),
    };
  }
  return { version: 1, profile, plugins: out, catalog };
}

/** The profile to build: --profile, then TERMIX_PLUGIN_PROFILE, then standard. */
function resolveProfile(argv = process.argv, env = process.env) {
  const flag = argv.indexOf("--profile");
  const value =
    (flag !== -1 ? argv[flag + 1] : env.TERMIX_PLUGIN_PROFILE) ||
    DEFAULT_PROFILE;
  if (!PROFILES.includes(value) && value !== EMPTY_PROFILE) {
    throw new Error(
      `unknown plugin profile "${value}", use ${PROFILES.join(", ")}`,
    );
  }
  return value;
}

/** The plugins a profile ships: its own tier and every smaller one. */
function pluginsForProfile(plugins, profile) {
  if (profile === EMPTY_PROFILE) return [];
  const rank = PROFILES.indexOf(profile);
  return plugins.filter((plugin) => PROFILES.indexOf(plugin.tier) <= rank);
}

/**
 * Pins the newest registry version of each wanted plugin. `ids` is the list
 * to pin, or null for every plugin in the index. `current` is the existing
 * pin list, so fields the registry does not know (onboarding, tier) carry over;
 * a plugin new to the list takes them from `defaults` (plugin-tiers.json),
 * else starts in the full tier. coreVersion, when given,
 * skips releases whose engine.termix range does not include it, so the image
 * never ships a plugin its own core cannot run. With ids null, a plugin new to
 * the list that has no usable release (only betas, say) is left out.
 */
function pinsFromIndex(
  index,
  ids,
  current = [],
  coreVersion = null,
  defaults = {},
  builtIn = builtInFeatureIds(),
) {
  const plugins = Array.isArray(index?.plugins) ? index.plugins : [];
  const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const currentById = new Map(current.map((entry) => [entry.id, entry]));
  const wanted = (ids ?? plugins.map((plugin) => plugin.id)).filter(
    (id) => !builtIn.has(id),
  );
  const pins = [...wanted].sort().map((id) => {
    const listed = byId.get(id);
    // gated holds releases that need a newer Termix than old builds check for.
    const latest = [...(listed?.versions ?? []), ...(listed?.gated ?? [])]
      .filter((entry) => semver.valid(entry.version))
      .filter((entry) => !semver.prerelease(entry.version))
      .filter(
        (entry) =>
          !coreVersion ||
          !entry.engine?.termix ||
          semver.satisfies(coreVersion, entry.engine.termix, {
            includePrerelease: true,
          }),
      )
      .sort((a, b) => semver.rcompare(a.version, b.version))[0];
    if (!latest) {
      if (ids === null && !currentById.has(id)) return null;
      throw new Error(`${id} is not in the registry index`);
    }
    const existing = currentById.get(id);
    const onboarding = existing
      ? existing.onboarding
      : defaults[id]?.onboarding;
    const defaultLook = existing?.defaultLook === true;
    const tier = existing?.tier ?? defaults[id]?.tier ?? "full";
    return {
      id,
      source: "tmxplug",
      url: latest.url,
      sha256: latest.sha256,
      tier,
      ...(onboarding ? { onboarding } : {}),
      ...(defaultLook ? { defaultLook } : {}),
    };
  });
  return pins.filter(Boolean);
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
 * Used in development to stage local plugin builds instead of the pins.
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

/** True when a plugin repo has never been built or its sources changed since. */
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

/** Copies a local plugin build into the staging folder. */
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
  PROFILES,
  builtInFeatureIds,
  resolveProfile,
  pluginsForProfile,
  findLocalPluginBuilds,
  isLocalBuildStale,
  localSdkBuildCommand,
  rebuildLocalPlugins,
  copyLocalBuild,
  parseBundledPlugins,
  buildBundledIndex,
  pinsFromIndex,
  loadBundledPlugins,
  parsePluginTiers,
  loadPluginTiers,
  checkSha256,
  fetchArtifact,
  extractArtifact,
};
