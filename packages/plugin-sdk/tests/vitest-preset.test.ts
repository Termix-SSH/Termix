import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { pluginVitestConfig } from "../src/vitest-preset.js";

let root: string | null = null;

afterEach(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true });
  root = null;
});

function pluginIn(dirs: string[]): string {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "vitest-preset-"));
  for (const dir of dirs)
    fs.mkdirSync(path.join(root, dir), { recursive: true });
  const plugin = path.join(root, "plugins", "demo");
  fs.mkdirSync(plugin, { recursive: true });
  fs.writeFileSync(path.join(plugin, "manifest.json"), '{"id":"demo"}');
  return pathToFileURL(path.join(plugin, "vitest.config.ts")).href;
}

describe("pluginVitestConfig", () => {
  it("points the browser entries at the kit inside a Termix checkout", () => {
    const config = pluginVitestConfig(pluginIn(["packages/plugin-kit/src/ui"]));
    const alias = config.resolve.alias;
    const kit = path.join(root!, "packages", "plugin-kit", "src");
    expect(alias["@termix-ssh/plugin-sdk/frontend"]).toBe(
      path.join(kit, "sdk", "frontend.ts"),
    );
    expect(alias["@termix-ssh/plugin-sdk/ui"]).toBe(
      path.join(kit, "ui", "plugin-host", "sdk-ui.ts"),
    );
    expect(alias["@termix-ssh/plugin-host/testing"]).toBe(
      path.join(kit, "ui", "plugin-host", "testing-host.tsx"),
    );
    expect(alias["@"]).toBe(path.join(kit, "ui"));
  });

  it("keeps Vitest 5 from adding the shared parts to each project twice", () => {
    const { projects } = pluginVitestConfig(pluginIn([])).test;
    expect(projects.map((project) => project.extends)).toEqual([false, false]);
  });

  it("never points at core's own src/ui", () => {
    const config = pluginIn(["src/ui"]);
    const alias = pluginVitestConfig(config).resolve.alias;
    expect(alias["@"]).toBeUndefined();
    expect(alias["@termix-ssh/plugin-host/testing"]).toMatch(
      /host[\\/]testing-host\.js$/,
    );
  });
});
