import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import featureStringsJson from "@/locales/en.json";

const labels: Record<string, string> =
  featureStringsJson.features.sync.sync.entities;

/** Every kind of data something registers for sync. */
function registeredTypes(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts"))
    .flatMap((file) => {
      const code = fs.readFileSync(path.join(dir, file), "utf8");
      return [...code.matchAll(/registerEntity\([^"]*?\btype: "(\w+)"/g)].map(
        (match) => match[1],
      );
    });
}

describe("sync entity labels", () => {
  it("names every kind of data that syncs", () => {
    const types = ["sync", "features"].flatMap((dir) =>
      registeredTypes(path.resolve("src/backend", dir)),
    );
    expect(types).toContain("hosts");
    expect(types).toContain("hostMetricsLayouts");
    expect(types.length).toBeGreaterThanOrEqual(21);
    expect(types.filter((type) => !labels[type])).toEqual([]);
  });
});
