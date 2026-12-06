const fs = require("fs");
const path = require("path");
const { chmodSpawnHelpers } = require("../../scripts/patch-node-pty.cjs");

const repoRoot = path.resolve(__dirname, "..", "..");

/**
 * The SDK is a workspace package, so electron-builder skips it, yet core and
 * every plugin import it at runtime. Ship its package.json and dist the way
 * the Docker image does.
 */
function copyPluginSdk(resourcesDir, sdkDir = path.join(repoRoot, "packages", "plugin-sdk")) {
  const target = path.join(
    resourcesDir,
    "app.asar.unpacked",
    "node_modules",
    "@termix-ssh",
    "plugin-sdk",
  );
  const dist = path.join(sdkDir, "dist");
  if (!fs.existsSync(dist)) {
    throw new Error(`Plugin SDK is not built (${dist}). Run: npm run build:sdk`);
  }
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });
  fs.copyFileSync(path.join(sdkDir, "package.json"), path.join(target, "package.json"));
  fs.cpSync(dist, path.join(target, "dist"), { recursive: true });
  return target;
}

exports.copyPluginSdk = copyPluginSdk;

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

exports.default = async function afterPack(context) {
  const { targets, appOutDir } = context;

  const isDir = targets.some((t) => t.name === "dir");
  if (isDir) {
    const markerPath = path.join(appOutDir, ".portable");
    fs.writeFileSync(markerPath, "");
  }

  const resourcesDir = resourcesDirFor(context);

  copyPluginSdk(resourcesDir);
  checkPluginRuntime(resourcesDir, context);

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
