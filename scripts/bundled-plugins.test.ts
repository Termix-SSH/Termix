import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  builtInFeatureIds,
  findLocalPluginBuilds,
  isLocalBuildStale,
  localSdkBuildCommand,
  rebuildLocalPlugins,
  copyLocalBuild,
} from "./lib/bundled-plugins.cjs";

const cleanups: Array<() => void> = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-bundled-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

describe("local plugin builds", () => {
  it("keeps staged local plugins out of desktop packages", () => {
    const config = JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../electron-builder.json"),
        "utf8",
      ),
    );
    expect(config.files).toContain("!dist/plugins/**/*");
    expect(config.asarUnpack).not.toContain("dist/plugins/**/*");
  });

  it("finds built repos by manifest id and skips unbuilt ones", () => {
    const dir = tempDir();
    const built = path.join(dir, "Plugin-Files");
    fs.mkdirSync(path.join(built, "dist"), { recursive: true });
    fs.writeFileSync(
      path.join(built, "manifest.json"),
      JSON.stringify({ id: "example-tool" }),
    );
    const unbuilt = path.join(dir, "Plugin-Other");
    fs.mkdirSync(unbuilt);
    fs.writeFileSync(
      path.join(unbuilt, "manifest.json"),
      JSON.stringify({ id: "other" }),
    );

    const builds = findLocalPluginBuilds(dir);
    expect([...builds.keys()]).toEqual(["example-tool"]);
    expect(findLocalPluginBuilds(null).size).toBe(0);
  });

  it("copies only the files a bundled plugin needs", () => {
    const repo = tempDir();
    fs.mkdirSync(path.join(repo, "dist"));
    fs.writeFileSync(path.join(repo, "dist", "frontend.js"), "x");
    fs.writeFileSync(path.join(repo, "manifest.json"), "{}");
    fs.mkdirSync(path.join(repo, "src"));

    const out = path.join(tempDir(), "file-manager");
    copyLocalBuild(repo, out);
    expect(fs.existsSync(path.join(out, "dist", "frontend.js"))).toBe(true);
    expect(fs.existsSync(path.join(out, "manifest.json"))).toBe(true);
    expect(fs.existsSync(path.join(out, "src"))).toBe(false);
  });

  it("copies a local build's theme files", () => {
    const repo = tempDir();
    fs.mkdirSync(path.join(repo, "dist"), { recursive: true });
    fs.mkdirSync(path.join(repo, "themes"), { recursive: true });
    fs.writeFileSync(path.join(repo, "dist", "backend.js"), "export {}");
    fs.writeFileSync(path.join(repo, "themes", "paper.css"), ".paper{}");
    fs.writeFileSync(
      path.join(repo, "manifest.json"),
      JSON.stringify({
        id: "inks",
        contributes: { themes: [{ id: "paper", css: "themes/paper.css" }] },
      }),
    );
    const out = path.join(tempDir(), "inks");
    copyLocalBuild(repo, out);
    expect(fs.existsSync(path.join(out, "themes", "paper.css"))).toBe(true);
  });
});

describe("rebuilding local plugins", () => {
  function repo(dir: string, name: string, id: string): string {
    const root = path.join(dir, name);
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.mkdirSync(path.join(root, "node_modules"));
    fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify({ id }));
    fs.writeFileSync(path.join(root, "src", "index.ts"), "x");
    return root;
  }

  function touch(file: string, secondsAgo: number) {
    const time = new Date(Date.now() - secondsAgo * 1000);
    fs.utimesSync(file, time, time);
  }

  it("is stale with no dist or with a source newer than the build", () => {
    const root = repo(tempDir(), "Plugin-A", "a");
    expect(isLocalBuildStale(root)).toBe(true);

    fs.mkdirSync(path.join(root, "dist"));
    fs.writeFileSync(path.join(root, "dist", "frontend.js"), "x");
    touch(path.join(root, "manifest.json"), 60);
    touch(path.join(root, "src", "index.ts"), 60);
    expect(isLocalBuildStale(root)).toBe(false);

    touch(path.join(root, "src", "index.ts"), 0);
    touch(path.join(root, "dist", "frontend.js"), 30);
    expect(isLocalBuildStale(root)).toBe(true);
  });

  it("is stale when the SDK CLI changed after the build", () => {
    const root = repo(tempDir(), "Plugin-A", "a");
    const cli = path.join(tempDir(), "cli");
    fs.mkdirSync(cli);
    fs.writeFileSync(path.join(cli, "index.mjs"), "x");
    fs.mkdirSync(path.join(root, "dist"));
    fs.writeFileSync(path.join(root, "dist", "frontend.js"), "x");
    touch(path.join(root, "manifest.json"), 60);
    touch(path.join(root, "src", "index.ts"), 60);
    touch(path.join(cli, "index.mjs"), 60);
    expect(isLocalBuildStale(root, cli)).toBe(false);

    touch(path.join(root, "dist", "frontend.js"), 30);
    touch(path.join(cli, "index.mjs"), 0);
    expect(isLocalBuildStale(root, cli)).toBe(true);
    expect(isLocalBuildStale(root)).toBe(false);
  });

  it("survives a build replacing dist during the scan", () => {
    const root = repo(tempDir(), "Plugin-A", "a");
    const gone = path.join(root, "dist", "migrations", "postgres");
    fs.mkdirSync(gone, { recursive: true });
    fs.writeFileSync(path.join(root, "manifest.json"), "{}");
    const realStat = fs.statSync;
    const spy = vi.spyOn(fs, "statSync").mockImplementation(((
      target: string,
    ) => {
      if (target === gone) {
        throw Object.assign(new Error("gone"), { code: "ENOENT" });
      }
      return realStat(target);
    }) as typeof fs.statSync);
    try {
      expect(() => isLocalBuildStale(root)).not.toThrow();
    } finally {
      spy.mockRestore();
    }
  });

  it("builds with this checkout's SDK CLI, not the plugin's own", () => {
    const [command, args] = localSdkBuildCommand();
    expect(command).toBe(process.execPath);
    expect(args).toEqual([
      path.resolve(
        __dirname,
        "..",
        "packages",
        "plugin-sdk",
        "cli",
        "index.mjs",
      ),
      "build",
    ]);
  });

  it("builds only stale repos for bundled ids that have node_modules", () => {
    const dir = tempDir();
    repo(dir, "Plugin-A", "a");
    repo(dir, "Plugin-B", "b");
    const noDeps = repo(dir, "Plugin-C", "c");
    fs.rmSync(path.join(noDeps, "node_modules"), { recursive: true });

    const run: string[] = [];
    const rebuilt = rebuildLocalPlugins(
      dir,
      new Set(["a", "c"]),
      (_repo: string, id: string) => run.push(id),
    );
    expect(rebuilt).toEqual(["a"]);
    expect(run).toEqual(["a"]);
    expect(rebuildLocalPlugins(null, new Set(["a"]), () => {})).toEqual([]);
  });

  it("builds every stale repo when no ids are given", () => {
    const dir = tempDir();
    repo(dir, "Plugin-A", "a");
    repo(dir, "Plugin-B", "b");
    const run: string[] = [];
    rebuildLocalPlugins(dir, null, (_repo: string, id: string) => run.push(id));
    expect(run.sort()).toEqual(["a", "b"]);
  });
});

describe("features built into core", () => {
  it("reads built-in ids from feature folders with a manifest", () => {
    const root = tempDir();
    const features = path.join(root, "src", "backend", "features");
    fs.mkdirSync(path.join(features, "alpha"), { recursive: true });
    fs.writeFileSync(path.join(features, "alpha", "manifest.ts"), "");
    fs.mkdirSync(path.join(features, "helpers"));
    expect([...builtInFeatureIds(root)]).toEqual(["alpha"]);
    expect(builtInFeatureIds(tempDir()).size).toBe(0);
  });

  it("never stages or builds a local repo of a built-in feature", () => {
    const dir = tempDir();
    for (const id of ["a", "b"]) {
      const root = path.join(dir, `Plugin-${id}`);
      fs.mkdirSync(path.join(root, "src"), { recursive: true });
      fs.mkdirSync(path.join(root, "node_modules"));
      fs.writeFileSync(
        path.join(root, "manifest.json"),
        JSON.stringify({ id }),
      );
      fs.writeFileSync(path.join(root, "src", "index.ts"), "x");
    }
    fs.mkdirSync(path.join(dir, "Plugin-b", "dist"));
    fs.mkdirSync(path.join(dir, "Plugin-a", "dist"));
    const builtIn = new Set(["a"]);
    expect([...findLocalPluginBuilds(dir, builtIn).keys()]).toEqual(["b"]);
    const run: string[] = [];
    rebuildLocalPlugins(
      dir,
      null,
      (_repo: string, id: string) => run.push(id),
      builtIn,
    );
    expect(run).not.toContain("a");
  });
});
