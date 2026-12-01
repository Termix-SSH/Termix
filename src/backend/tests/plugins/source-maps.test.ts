import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fillSourceHoles, readSourceMap } from "../../plugins/source-maps.js";

const map = (sourcesContent: unknown) =>
  JSON.stringify({
    version: 3,
    sources: ["../src/a.ts", "../node_modules/sixel/src/Colors.ts"],
    sourcesContent,
    mappings: "",
  });

describe("plugin source maps", () => {
  it("fills sources a dependency left out", () => {
    expect(
      JSON.parse(fillSourceHoles(map(["export {}", null]))).sourcesContent,
    ).toEqual(["export {}", ""]);
    expect(JSON.parse(fillSourceHoles(map(undefined))).sourcesContent).toEqual([
      "",
      "",
    ]);
  });

  it("leaves a whole map and anything that is not one as it was", () => {
    const whole = map(["a", "b"]);
    expect(fillSourceHoles(whole)).toBe(whole);
    expect(fillSourceHoles("not json")).toBe("not json");
  });

  it("reads the file again after it changes", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-maps-"));
    const file = path.join(dir, "frontend.js.map");
    try {
      fs.writeFileSync(file, map(["a", null]));
      expect(JSON.parse(readSourceMap(file)).sourcesContent).toEqual(["a", ""]);
      fs.writeFileSync(file, map(["b", "c"]));
      fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
      expect(JSON.parse(readSourceMap(file)).sourcesContent).toEqual([
        "b",
        "c",
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
