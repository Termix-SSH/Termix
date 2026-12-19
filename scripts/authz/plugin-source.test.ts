import path from "node:path";
import { describe, expect, it } from "vitest";
import { pluginSource } from "./lib/plugin-source.mjs";

const coreDir = path.resolve("/core");
const none = () => false;
const all = () => true;

describe("pluginSource", () => {
  it("uses the given local plugin repos", () => {
    expect(
      pluginSource({ coreDir, local: ["/seed"], localOne: [], exists: none }),
    ).toEqual({ local: ["/seed"], localOne: [] });
  });

  it("uses --plugins when given", () => {
    expect(pluginSource({ coreDir, plugins: "/staged", exists: none })).toEqual(
      { dir: path.resolve("/staged") },
    );
  });

  it("uses dist/plugins when the seed plugins are built there", () => {
    expect(pluginSource({ coreDir, exists: all })).toEqual({
      dir: path.join(coreDir, "dist/plugins"),
    });
  });

  it("builds the seed plugins when a plain run has none, like the release gate", () => {
    expect(pluginSource({ coreDir, exists: none })).toEqual({
      seed: path.join(coreDir, "node_modules/.cache/authz-seed"),
    });
  });
});
