import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { groupedLoaders, iconsByLetter } from "./vite-plugin-icon-files.mjs";

const map = fs.readFileSync(
  path.resolve(
    __dirname,
    "../node_modules/lucide-react/dist/esm/dynamicIconImports.mjs",
  ),
  "utf8",
);

describe("plugin icon files", () => {
  it("puts every icon of the package in a file for its letter", () => {
    const total = map.match(/=> import\(/g)!.length;
    const grouped = groupedLoaders(map);
    expect(grouped.match(/=> import\(/g)).toHaveLength(total);
    const letters = iconsByLetter(map);
    expect(letters.size).toBeLessThanOrEqual(27);
    expect(letters.get("z")).toContain("zap");
  });

  it("keeps the other names of an icon", () => {
    expect(
      groupedLoaders(`  "alarm-check": () => import('./icons/clock.mjs'),`),
    ).toContain(
      `"alarm-check": () => import("virtual:termix-plugin-icons/c").then((m) => ({ default: m["clock"] }))`,
    );
  });
});
