import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const {
  default: beforePack,
  withDependencies,
  pluginPackages,
} = require("../../../../packaging/build/before-pack.cjs") as {
  default: (context: {
    packager: { config: { asarUnpack: string[] } };
  }) => Promise<void>;
  withDependencies: (names: string[], root?: string) => string[];
  pluginPackages: (root?: string) => Promise<string[]>;
};

let dir: string | undefined;
afterEach(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function install(folder: string, pkg: Record<string, unknown>) {
  const target = path.join(dir!, "node_modules", folder);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, "package.json"), JSON.stringify(pkg));
}

describe("packages unpacked for plugin processes", () => {
  it("follows dependencies, nested copies and loops", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-before-pack-"));
    install("a", { dependencies: { b: "1", c: "1" } });
    install("a/node_modules/b", { dependencies: { d: "1" } });
    install("b", { dependencies: { unused: "1" } });
    install("c", { dependencies: { a: "1" } });
    install("d", {});
    install("unused", {});
    expect(withDependencies(["a"], dir)).toEqual(["a", "b", "c", "d"]);
  });

  it("skips an optional package that is not installed", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-before-pack-"));
    install("a", { optionalDependencies: { "a-win32-x64": "1" } });
    expect(withDependencies(["a"], dir)).toEqual(["a"]);
  });

  it("starts from the packages the SDK shares with plugins", async () => {
    const names = await pluginPackages();
    expect(names).toEqual(expect.arrayContaining(["semver", "ws", "axios"]));
    expect(names).not.toContain("@termix-ssh/plugin-sdk");
    expect(names.filter((name) => name.includes("*"))).toEqual([]);
  });

  it("adds each one to the builder's list once and keeps what was there", async () => {
    const config = { asarUnpack: ["node_modules/ws/**/*", "public/icon.*"] };
    await beforePack({ packager: { config } });
    expect(config.asarUnpack.slice(0, 2)).toEqual([
      "node_modules/ws/**/*",
      "public/icon.*",
    ]);
    expect(config.asarUnpack).toContain("node_modules/semver/**/*");
    expect(new Set(config.asarUnpack).size).toBe(config.asarUnpack.length);
  });
});

describe("the desktop package", () => {
  const config = JSON.parse(fs.readFileSync("electron-builder.json", "utf8"));

  it("unpacks named packages only, never all of them", () => {
    expect(config.beforePack).toBe("packaging/build/before-pack.cjs");
    expect(config.asarUnpack).not.toContain("node_modules/**/*");
    expect(config.asarUnpack).not.toContain("dist/**/*");
    expect(config.asarUnpack).not.toContain("dist/backend/**/*");
  });

  it("keeps the sandbox launch rules inside the checked archive", () => {
    expect(config.asarUnpack).toContain(
      "!dist/backend/backend/plugins/sandbox/launcher/**/*",
    );
  });
});
