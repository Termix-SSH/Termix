const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const repoRoot = path.resolve(__dirname, "..", "..");

/** The names of the packages and of everything they depend on. */
function withDependencies(names, root = repoRoot) {
  const seen = new Set();
  const found = new Set();
  function add(name, from) {
    let dir = from;
    while (!fs.existsSync(path.join(dir, "node_modules", name, "package.json"))) {
      const parent = path.dirname(dir);
      // An optional package for another system.
      if (dir === root || parent === dir) return;
      dir = parent;
    }
    const folder = path.join(dir, "node_modules", name);
    if (seen.has(folder)) return;
    seen.add(folder);
    found.add(name);
    const pkg = JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8"));
    for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
      add(dep, folder);
    }
  }
  for (const name of names) add(name, root);
  return [...found].sort();
}

/** What plugins import from Termix instead of bringing their own copy. */
async function pluginPackages(root = repoRoot) {
  const list = path.join(root, "packages", "plugin-sdk", "cli", "lib", "externals.mjs");
  const { BACKEND_EXTERNALS } = await import(pathToFileURL(list).href);
  // The SDK itself is in electron-builder.json, and uses semver.
  return [
    "semver",
    ...BACKEND_EXTERNALS.filter(
      (name) => !name.endsWith("/*") && name !== "@termix-ssh/plugin-sdk",
    ),
  ];
}

/**
 * Plugin processes run on plain Node, which can't read app.asar, so the
 * packages they share with Termix are unpacked next to it. electron-builder
 * lays node_modules out anew, but each of these ends up at the top or inside
 * another one of them.
 */
exports.default = async function beforePack({ packager }) {
  if (!fs.existsSync(path.join(repoRoot, "packages", "plugin-sdk", "dist"))) {
    throw new Error("The plugin SDK is not built. Run: npm run build:sdk");
  }
  const { config } = packager;
  const names = withDependencies(await pluginPackages());
  config.asarUnpack = [
    ...new Set([...config.asarUnpack, ...names.map((name) => `node_modules/${name}/**/*`)]),
  ];
};

exports.withDependencies = withDependencies;
exports.pluginPackages = pluginPackages;
