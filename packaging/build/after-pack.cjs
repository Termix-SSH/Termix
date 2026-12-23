const fs = require("fs");
const path = require("path");
const { chmodSpawnHelpers } = require("../../scripts/patch-node-pty.cjs");
const { fileArchitectures, foreign } = require("../../scripts/binary-arch.cjs");

/** Mac App Store builds report "mas", not "darwin", but are still .app bundles. */
function resourcesDirFor({ electronPlatformName, appOutDir, packager }) {
  return ["darwin", "mas"].includes(electronPlatformName)
    ? path.join(
        appOutDir,
        `${packager.appInfo.productFilename}.app`,
        "Contents",
        "Resources",
      )
    : path.join(appOutDir, "resources");
}

exports.resourcesDirFor = resourcesDirFor;

/** electron-builder's Arch enum. */
const ARCH_NAMES = ["ia32", "x64", "armv7l", "arm64", "universal"];

/**
 * CI builds stop when the plugin runtime did not make it into the package,
 * since that app can't start any plugin. Local builds only warn.
 */
function checkPluginRuntime(
  resourcesDir,
  { electronPlatformName, arch },
  { env = process.env, pin = require("../../electron/plugin-node.json") } = {},
) {
  const platform = electronPlatformName === "mas" ? "darwin" : electronPlatformName;
  const archName = typeof arch === "number" ? ARCH_NAMES[arch] : arch;
  const arches = archName === "universal" ? ["x64", "arm64"] : [archName];
  if (!arches.every((a) => pin.builds?.[`${platform}-${a}`])) return null;
  const exe = platform === "win32" ? ".exe" : "";
  const dir = path.join(resourcesDir, "plugin-runtime");
  const missing = [`node${exe}`, `termix-plugin-jail${exe}`].filter(
    (name) => !fs.existsSync(path.join(dir, name)),
  );
  if (missing.length === 0) return null;
  const message = `The plugin runtime is missing from ${dir} (${missing.join(", ")}). Run: node scripts/build-plugin-runtime.cjs --platform ${platform} --arch ${arches.join(",")}`;
  if (env.CI === "true" || env.TERMIX_REQUIRE_PLUGIN_RUNTIME === "1") {
    throw new Error(message);
  }
  console.warn(`[afterPack] ${message}`);
  return message;
}

exports.checkPluginRuntime = checkPluginRuntime;

/**
 * A cross arch build keeps the host's compiled build/ folder in packages that
 * ship prebuilds, and node-gyp-build loads build/ first. Drop it when its
 * binaries are for another arch so the matching prebuild is used.
 */
function dropForeignBuilds(resourcesDir, { electronPlatformName, arch }) {
  const platform = electronPlatformName === "mas" ? "darwin" : electronPlatformName;
  const archName = typeof arch === "number" ? ARCH_NAMES[arch] : arch;
  const dropped = [];
  if (!["x64", "arm64"].includes(archName)) return dropped;
  function nodeFiles(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) return nodeFiles(file);
      return entry.name.endsWith(".node") ? [file] : [];
    });
  }
  function walk(dir) {
    const build = path.join(dir, "build");
    const prebuilds = path.join(dir, "prebuilds");
    if (fs.existsSync(path.join(build, "Release")) && fs.existsSync(prebuilds)) {
      const hasPrebuild = fs
        .readdirSync(prebuilds)
        .some((name) => {
          const [os, cpus = ""] = name.replace(/\.node$/, "").split("-");
          return os === platform && cpus.split("+").includes(archName);
        });
      const wrong = nodeFiles(build).some(
        (file) => !fileArchitectures(file).includes(archName),
      );
      if (hasPrebuild && wrong) {
        fs.rmSync(build, { recursive: true, force: true });
        dropped.push(dir);
      }
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.isSymbolicLink() && entry.name !== "build")
        walk(path.join(dir, entry.name));
    }
  }
  const modules = path.join(resourcesDir, "app.asar.unpacked", "node_modules");
  if (fs.existsSync(modules)) walk(modules);
  return dropped;
}

exports.dropForeignBuilds = dropForeignBuilds;

/**
 * Packages bring compiled files for every system. Only this one's are kept.
 * The two halves of a universal macOS build must hold the same files, so
 * those keep both chips.
 */
function dropForeignFiles(resourcesDir, { electronPlatformName, arch, appOutDir }) {
  const platform = electronPlatformName === "mas" ? "darwin" : electronPlatformName;
  const archName = typeof arch === "number" ? ARCH_NAMES[arch] : arch;
  const universal = archName === "universal" || /-temp$/.test(appOutDir);
  const arches = universal ? ["x64", "arm64"] : [archName];
  const modules = path.join(resourcesDir, "app.asar.unpacked", "node_modules");
  const dropped = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      const name = path.relative(resourcesDir, file);
      const muslOnly = platform === "linux" && /linuxmusl|\.musl\.node$/.test(entry.name);
      if (muslOnly || arches.every((cpu) => foreign(name, platform, cpu))) {
        fs.rmSync(file, { recursive: true, force: true });
        dropped.push(name);
      } else if (entry.isDirectory()) {
        walk(file);
      }
    }
  }
  if (fs.existsSync(modules)) walk(modules);
  return dropped;
}

exports.dropForeignFiles = dropForeignFiles;

/**
 * Node looks up from the unpacked packages for a package.json, and a plugin's
 * process may not read the folders above the app. This one ends the search.
 * A merged macOS app has its files in app-x64 and app-arm64, which got theirs
 * before the merge.
 */
function endPackageSearch(resourcesDir) {
  const unpacked = path.join(resourcesDir, "app.asar.unpacked");
  if (!fs.existsSync(unpacked)) return null;
  const file = path.join(unpacked, "package.json");
  fs.writeFileSync(file, `${JSON.stringify({ type: "commonjs" })}\n`);
  return file;
}

exports.endPackageSearch = endPackageSearch;

exports.default = async function afterPack(context) {
  const { targets, appOutDir } = context;

  const isDir = targets.some((t) => t.name === "dir");
  if (isDir) {
    const markerPath = path.join(appOutDir, ".portable");
    fs.writeFileSync(markerPath, "");
  }

  const resourcesDir = resourcesDirFor(context);

  endPackageSearch(resourcesDir);
  checkPluginRuntime(resourcesDir, context);
  for (const dir of dropForeignBuilds(resourcesDir, context)) {
    console.log(`[afterPack] Dropped ${dir}/build built for another arch`);
  }
  console.log(
    `[afterPack] Dropped ${dropForeignFiles(resourcesDir, context).length} files and folders for other systems`,
  );

  if (context.electronPlatformName === "win32") {
    return;
  }

  const nodePtyDir = path.join(
    resourcesDir,
    "app.asar.unpacked",
    "node_modules",
    "node-pty",
  );
  const fixed = chmodSpawnHelpers(nodePtyDir);
  if (fixed > 0) {
    console.log(
      `[afterPack] Restored execute bit on ${fixed} packaged spawn-helper binary(ies)`,
    );
  }
};
