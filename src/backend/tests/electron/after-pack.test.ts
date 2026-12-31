import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const {
  resourcesDirFor,
  checkPluginRuntime,
  dropForeignBuilds,
  dropForeignFiles,
  endPackageSearch,
} = require("../../../../packaging/build/after-pack.cjs") as {
  dropForeignBuilds: (
    resourcesDir: string,
    context: { electronPlatformName: string; arch: number | string },
  ) => string[];
  dropForeignFiles: (
    resourcesDir: string,
    context: {
      electronPlatformName: string;
      arch: number | string;
      appOutDir: string;
    },
  ) => string[];
  endPackageSearch: (resourcesDir: string) => string | null;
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

describe("afterPack resources folder", () => {
  it.each(["darwin", "mas"])(
    "is inside the app bundle for %s builds",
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
    "is resources for %s builds",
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

describe("afterPack files for other systems", () => {
  const files = [
    "node-pty/prebuilds/darwin-arm64/pty.node",
    "node-pty/prebuilds/darwin-x64/pty.node",
    "node-pty/prebuilds/win32-x64/pty.node",
    "node-pty/lib/index.js",
    "@serialport/bindings-cpp/prebuilds/linux-x64/node.glibc.node",
    "@serialport/bindings-cpp/prebuilds/linux-x64/node.musl.node",
    "@vendor/tool-linux-x64/lib/tool.node",
    "@vendor/tool-linuxmusl-x64/lib/tool.node",
    "@vendor/tool-win32-x64/lib/tool.node",
  ];

  function left(electronPlatformName: string, arch: string, out = "/out") {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-after-pack-"));
    const modules = path.join(dir, "app.asar.unpacked", "node_modules");
    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(modules, file)), { recursive: true });
      fs.writeFileSync(path.join(modules, file), "");
    }
    dropForeignFiles(dir, { electronPlatformName, arch, appOutDir: out });
    return files.filter((file) => fs.existsSync(path.join(modules, file)));
  }

  it("keeps only glibc x64 files in a Linux x64 package", () => {
    expect(left("linux", "x64")).toEqual([
      "node-pty/lib/index.js",
      "@serialport/bindings-cpp/prebuilds/linux-x64/node.glibc.node",
      "@vendor/tool-linux-x64/lib/tool.node",
    ]);
  });

  it("keeps only x64 Windows files in a Windows x64 package", () => {
    expect(left("win32", "x64")).toEqual([
      "node-pty/prebuilds/win32-x64/pty.node",
      "node-pty/lib/index.js",
      "@vendor/tool-win32-x64/lib/tool.node",
    ]);
  });

  it("keeps one chip in a single chip macOS package", () => {
    expect(left("darwin", "arm64")).toEqual([
      "node-pty/prebuilds/darwin-arm64/pty.node",
      "node-pty/lib/index.js",
    ]);
  });

  it("keeps the same files in both halves of a universal macOS build", () => {
    const both = [
      "node-pty/prebuilds/darwin-arm64/pty.node",
      "node-pty/prebuilds/darwin-x64/pty.node",
      "node-pty/lib/index.js",
    ];
    expect(left("darwin", "x64", "/out/mac-universal-x64-temp")).toEqual(both);
    fs.rmSync(dir, { recursive: true });
    expect(left("mas", "arm64", "/out/mas-universal-arm64-temp")).toEqual(both);
    fs.rmSync(dir, { recursive: true });
    expect(left("darwin", "universal", "/out/mac-universal")).toEqual(both);
  });
});

describe("afterPack package search", () => {
  it("stops Node from looking above the app for a package.json", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-after-pack-"));
    fs.mkdirSync(path.join(dir, "app.asar.unpacked"));
    const file = endPackageSearch(dir)!;
    expect(file).toBe(path.join(dir, "app.asar.unpacked", "package.json"));
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({
      type: "commonjs",
    });
  });

  it("leaves a merged macOS app alone, whose halves have theirs", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-after-pack-"));
    fs.mkdirSync(path.join(dir, "app-x64.asar.unpacked"));
    expect(endPackageSearch(dir)).toBeNull();
    expect(fs.readdirSync(dir)).toEqual(["app-x64.asar.unpacked"]);
  });
});
