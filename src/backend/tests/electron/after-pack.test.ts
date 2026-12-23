import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const {
  copyPluginSdk,
  resourcesDirFor,
  checkPluginRuntime,
  dropForeignBuilds,
  endPackageSearch,
} = require("../../../../packaging/build/after-pack.cjs") as {
  dropForeignBuilds: (
    resourcesDir: string,
    context: { electronPlatformName: string; arch: number | string },
  ) => string[];
  endPackageSearch: (resourcesDir: string) => string;
  copyPluginSdk: (resourcesDir: string, sdkDir?: string) => string;
  checkPluginRuntime: (
    resourcesDir: string,
    context: { electronPlatformName: string; arch: number | string },
    deps?: {
      env?: Record<string, string | undefined>;
      pin?: { builds: Record<string, unknown> };
    },
  ) => string | null;
  resourcesDirFor: (context: {
    electronPlatformName: string;
    appOutDir: string;
    packager: { appInfo: { productFilename: string } };
  }) => string;
};

let dir: string;
afterEach(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

describe("afterPack plugin SDK copy", () => {
  it("ships the SDK package.json and dist where the packaged backend resolves it", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-after-pack-"));
    const sdk = path.join(dir, "sdk");
    fs.mkdirSync(path.join(sdk, "dist"), { recursive: true });
    fs.mkdirSync(path.join(sdk, "src"));
    fs.writeFileSync(
      path.join(sdk, "package.json"),
      '{"name":"@termix-ssh/plugin-sdk"}',
    );
    fs.writeFileSync(path.join(sdk, "dist", "settings.js"), "export {};");
    fs.writeFileSync(path.join(sdk, "src", "settings.ts"), "");
    const resources = path.join(dir, "resources");

    const target = copyPluginSdk(resources, sdk);

    expect(target).toBe(
      path.join(
        resources,
        "app.asar.unpacked",
        "node_modules",
        "@termix-ssh",
        "plugin-sdk",
      ),
    );
    expect(fs.readdirSync(target).sort()).toEqual(["dist", "package.json"]);
    expect(fs.existsSync(path.join(target, "dist", "settings.js"))).toBe(true);
  });

  it("stops the build when the SDK was never built", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-after-pack-"));
    const sdk = path.join(dir, "sdk");
    fs.mkdirSync(sdk);
    fs.writeFileSync(path.join(sdk, "package.json"), "{}");
    expect(() => copyPluginSdk(path.join(dir, "resources"), sdk)).toThrow(
      "npm run build:sdk",
    );
  });

  it.each(["darwin", "mas"])(
    "copies into the app bundle for %s builds",
    (electronPlatformName) => {
      const context = {
        electronPlatformName,
        appOutDir: "/out",
        packager: { appInfo: { productFilename: "Termix" } },
      };
      expect(resourcesDirFor(context)).toBe(
        path.join("/out", "Termix.app", "Contents", "Resources"),
      );
    },
  );

  it.each(["win32", "linux"])(
    "copies into resources for %s builds",
    (electronPlatformName) => {
      const context = {
        electronPlatformName,
        appOutDir: "/out",
        packager: { appInfo: { productFilename: "Termix" } },
      };
      expect(resourcesDirFor(context)).toBe(path.join("/out", "resources"));
    },
  );
});

describe("afterPack plugin runtime check", () => {
  const pin = {
    builds: { "darwin-x64": {}, "darwin-arm64": {}, "win32-x64": {} },
  };
  const ci = { CI: "true" };

  function resources(files: string[]) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-after-pack-"));
    const runtime = path.join(dir, "plugin-runtime");
    fs.mkdirSync(runtime, { recursive: true });
    for (const name of files) fs.writeFileSync(path.join(runtime, name), "");
    return dir;
  }

  it("stops a CI Mac App Store build that has no plugin runtime", () => {
    const res = resources([]);
    expect(() =>
      checkPluginRuntime(
        res,
        { electronPlatformName: "mas", arch: 4 },
        { env: ci, pin },
      ),
    ).toThrow(/plugin runtime is missing.*--platform darwin --arch x64,arm64/);
  });

  it("only warns on a local build", () => {
    const res = resources(["node"]);
    expect(
      checkPluginRuntime(
        res,
        { electronPlatformName: "darwin", arch: 3 },
        { env: {}, pin },
      ),
    ).toMatch(/termix-plugin-jail/);
  });

  it("passes when node and the sandbox helper are there", () => {
    const res = resources(["node.exe", "termix-plugin-jail.exe"]);
    expect(
      checkPluginRuntime(
        res,
        { electronPlatformName: "win32", arch: 1 },
        { env: ci, pin },
      ),
    ).toBeNull();
  });

  it("skips an arch with no pinned Node", () => {
    const res = resources([]);
    expect(
      checkPluginRuntime(
        res,
        { electronPlatformName: "win32", arch: 0 },
        { env: ci, pin },
      ),
    ).toBeNull();
  });
});

function elf(machine: number): Buffer {
  const header = Buffer.alloc(64);
  Buffer.from("7f454c46020101", "hex").copy(header);
  header.writeUInt16LE(machine, 18);
  return header;
}

describe("afterPack foreign native builds", () => {
  function serialport(buildMachine: number, prebuild: string) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-after-pack-"));
    const pkg = path.join(
      dir,
      "app.asar.unpacked",
      "node_modules",
      "@serialport",
      "bindings-cpp",
    );
    fs.mkdirSync(path.join(pkg, "build", "Release"), { recursive: true });
    fs.writeFileSync(
      path.join(pkg, "build", "Release", "bindings.node"),
      elf(buildMachine),
    );
    fs.mkdirSync(path.join(pkg, "prebuilds", prebuild), { recursive: true });
    return pkg;
  }

  it("drops an x64 build folder from an arm64 package that has an arm64 prebuild", () => {
    const pkg = serialport(62, "linux-arm64");
    expect(
      dropForeignBuilds(dir, { electronPlatformName: "linux", arch: 3 }),
    ).toEqual([pkg]);
    expect(fs.existsSync(path.join(pkg, "build"))).toBe(false);
    expect(fs.existsSync(path.join(pkg, "prebuilds", "linux-arm64"))).toBe(
      true,
    );
  });

  it("reads prebuilds shipped as one file per platform", () => {
    const pkg = serialport(62, "linux-x64");
    fs.rmSync(path.join(pkg, "prebuilds", "linux-x64"), { recursive: true });
    fs.writeFileSync(path.join(pkg, "prebuilds", "linux-arm64.node"), elf(183));
    expect(
      dropForeignBuilds(dir, { electronPlatformName: "linux", arch: "arm64" }),
    ).toEqual([pkg]);
  });

  it("keeps a build folder that matches the target arch", () => {
    const pkg = serialport(62, "linux-x64");
    expect(
      dropForeignBuilds(dir, { electronPlatformName: "linux", arch: "x64" }),
    ).toEqual([]);
    expect(fs.existsSync(path.join(pkg, "build", "Release"))).toBe(true);
  });

  it("keeps a wrong build folder when no prebuild would replace it", () => {
    const pkg = serialport(62, "linux-x64");
    expect(
      dropForeignBuilds(dir, { electronPlatformName: "linux", arch: "arm64" }),
    ).toEqual([]);
    expect(fs.existsSync(path.join(pkg, "build", "Release"))).toBe(true);
  });
});

describe("afterPack package search", () => {
  it("stops Node from looking above the app for a package.json", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-after-pack-"));
    fs.mkdirSync(path.join(dir, "app.asar.unpacked"));
    const file = endPackageSearch(dir);
    expect(file).toBe(path.join(dir, "app.asar.unpacked", "package.json"));
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({
      type: "commonjs",
    });
  });
});
