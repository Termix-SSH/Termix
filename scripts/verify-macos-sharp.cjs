const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const architectures = {
  x64: ["x64"],
  arm64: ["arm64"],
  universal: ["x64", "arm64"],
};

function expectedArchitecture(artifact) {
  const name = path.basename(artifact);
  if (name.includes("_x64_")) return "x64";
  if (name.includes("_arm64_")) return "arm64";
  if (name.includes("_universal_")) return "universal";
  throw new Error(`Cannot determine architecture from artifact name: ${name}`);
}

function findApp(root) {
  const pending = [root];
  while (pending.length) {
    const current = pending.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const candidate = path.join(current, entry.name);
      if (entry.isDirectory() && entry.name.endsWith(".app")) return candidate;
      if (entry.isDirectory()) pending.push(candidate);
    }
  }
  throw new Error(`No .app bundle found below ${root}`);
}

function containsFile(root, suffix) {
  const pending = [root];
  while (pending.length) {
    const current = pending.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const candidate = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(candidate);
      if (entry.isFile() && entry.name.endsWith(suffix)) return true;
    }
  }
  return false;
}

// electron-builder's mac config sets mergeASARs: false, so a universal build
// isn't a single merged app.asar. @electron/universal instead ships two full
// copies side by side (app-x64.asar[.unpacked] and app-arm64.asar[.unpacked])
// with a small chooser entrypoint that picks one at runtime based on
// process.arch. A plain (non-universal) build still has one app.asar.unpacked.
function unpackedModulesDir(app, arch, architecture) {
  const resources = path.join(app, "Contents/Resources");
  if (architecture === "universal") {
    return path.join(resources, `app-${arch}.asar.unpacked/node_modules`);
  }
  return path.join(resources, "app.asar.unpacked/node_modules");
}

function verifyApp(app, architecture, runtimeCheck) {
  for (const arch of architectures[architecture]) {
    const modules = unpackedModulesDir(app, arch, architecture);
    for (const [packageName, nativeSuffix] of [
      [`sharp-darwin-${arch}`, ".node"],
      [`sharp-libvips-darwin-${arch}`, ".dylib"],
    ]) {
      const packagePath = path.join(modules, "@img", packageName);
      if (
        !fs.existsSync(packagePath) ||
        !containsFile(packagePath, nativeSuffix)
      ) {
        throw new Error(
          `${path.basename(app)} is missing the native binary from @img/${packageName}`,
        );
      }
    }
  }

  if (!runtimeCheck) return;

  // The app has the runAsNode fuse off, so it can not run scripts. sharp is
  // N-API, so the runner's own node loads the packaged copy for its arch.
  const smoke = [
    "const sharp = require(process.argv[1]);",
    "sharp({create:{width:1,height:1,channels:4,background:'#000'}})",
    ".png().toBuffer().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });",
  ].join("");

  const arch = process.arch;
  if (!architectures[architecture].includes(arch)) return;
  const sharpPath = path.join(
    unpackedModulesDir(app, arch, architecture),
    "sharp",
  );
  const result = spawnSync(process.execPath, ["-e", smoke, sharpPath], {
    encoding: "utf8",
    timeout: 120_000,
  });
  if (result.status !== 0) {
    throw new Error(
      `${path.basename(app)} failed the ${arch} sharp runtime smoke test:\n${result.error || result.stderr || result.stdout}`,
    );
  }
}

const CPU_TYPES = { 0x01000007: "x64", 0x0100000c: "arm64" };

/** The architectures in a Mach-O file, thin or universal. */
function machOArchitectures(file) {
  const fd = fs.openSync(file, "r");
  const header = Buffer.alloc(4096);
  try {
    fs.readSync(fd, header, 0, header.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  const magic = header.readUInt32BE(0);
  if (magic === 0xcafebabe || magic === 0xcafebabf) {
    const size = magic === 0xcafebabe ? 20 : 32;
    const count = header.readUInt32BE(4);
    const found = [];
    for (let i = 0; i < count && 8 + (i + 1) * size <= header.length; i++) {
      found.push(CPU_TYPES[header.readUInt32BE(8 + i * size)] ?? "other");
    }
    return found;
  }
  if (header.readUInt32LE(0) === 0xfeedfacf) {
    return [CPU_TYPES[header.readUInt32LE(4)] ?? "other"];
  }
  return [];
}

/** Plugin backends run on this pinned Node; an app without it starts no plugin. */
function verifyPluginRuntime(app, architecture) {
  const runtime = path.join(app, "Contents/Resources/plugin-runtime");
  for (const name of ["node", "termix-plugin-jail"]) {
    const file = path.join(runtime, name);
    if (!fs.existsSync(file)) {
      throw new Error(
        `${path.basename(app)} is missing plugin-runtime/${name}`,
      );
    }
    const found = machOArchitectures(file);
    for (const arch of architectures[architecture]) {
      if (!found.includes(arch)) {
        throw new Error(
          `${path.basename(app)} plugin-runtime/${name} has no ${arch} code (found: ${found.join(", ") || "none"})`,
        );
      }
    }
  }
}

function codesignInfo(target, exec) {
  const details = exec("/usr/bin/codesign", ["-dv", "--verbose=2", target]);
  const team =
    /TeamIdentifier=([A-Z0-9]+)/.exec(details.stderr ?? "")?.[1] ?? null;
  const entitlements = exec("/usr/bin/codesign", [
    "-d",
    "--entitlements",
    "-",
    "--xml",
    target,
  ]);
  const valid =
    exec("/usr/bin/codesign", ["--verify", "--strict", target]).status === 0;
  return { team, valid, entitlements: `${entitlements.stdout ?? ""}` };
}

/**
 * A Mac App Store app runs inside Apple's app sandbox, and a program it
 * starts must be signed by the same team with the sandbox inherit
 * entitlement, or macOS kills it at launch.
 */
function verifyPluginRuntimeSignatures(
  app,
  exec = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" }),
) {
  const appTeam = codesignInfo(app, exec).team;
  if (!appTeam) throw new Error(`${path.basename(app)} is not signed`);
  for (const name of ["node", "termix-plugin-jail"]) {
    const file = path.join(app, "Contents/Resources/plugin-runtime", name);
    const info = codesignInfo(file, exec);
    if (!info.valid || info.team !== appTeam) {
      throw new Error(
        `plugin-runtime/${name} is not signed by the app's team (${info.team ?? "unsigned"}, app ${appTeam})`,
      );
    }
    for (const key of [
      "com.apple.security.app-sandbox",
      "com.apple.security.inherit",
    ]) {
      if (!info.entitlements.includes(key)) {
        throw new Error(`plugin-runtime/${name} lacks the ${key} entitlement`);
      }
    }
  }
}

function verifyArtifact(artifact) {
  const architecture = expectedArchitecture(artifact);
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "termix-sharp-"));
  let mountedAt;

  try {
    if (artifact.endsWith(".dmg")) {
      mountedAt = path.join(temporaryRoot, "mounted");
      fs.mkdirSync(mountedAt);
      execFileSync("hdiutil", [
        "attach",
        artifact,
        "-readonly",
        "-nobrowse",
        "-mountpoint",
        mountedAt,
      ]);
      const app = findApp(mountedAt);
      verifyApp(app, architecture, true);
      verifyPluginRuntime(app, architecture);
    } else if (artifact.endsWith(".pkg")) {
      const expanded = path.join(temporaryRoot, "expanded");
      execFileSync("pkgutil", ["--expand-full", artifact, expanded]);
      const app = findApp(expanded);
      verifyApp(app, architecture, false);
      verifyPluginRuntime(app, architecture);
      verifyPluginRuntimeSignatures(app);
    } else {
      throw new Error(`Unsupported macOS artifact: ${artifact}`);
    }
    console.log(
      `Verified macOS sharp and plugin runtime packaging: ${path.basename(artifact)}`,
    );
  } finally {
    if (mountedAt) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const args =
          attempt < 3 ? ["detach", mountedAt] : ["detach", "-force", mountedAt];
        if (spawnSync("hdiutil", args, { stdio: "ignore" }).status === 0) break;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
      }
    }
    fs.rmSync(temporaryRoot, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 1000,
    });
  }
}

module.exports = {
  expectedArchitecture,
  verifyApp,
  verifyPluginRuntime,
  verifyPluginRuntimeSignatures,
  machOArchitectures,
};

if (require.main === module) {
  if (process.platform !== "darwin") {
    throw new Error("macOS sharp artifact verification must run on macOS");
  }
  if (process.argv.length < 3) {
    throw new Error(
      "Usage: node scripts/verify-macos-sharp.cjs <artifact> [...]",
    );
  }

  for (const artifact of process.argv.slice(2))
    verifyArtifact(path.resolve(artifact));
}
