import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildPhoneFrame, frameIds } from "./build-phone-frames.mjs";
import { FRONTEND_EXTERNALS } from "../packages/plugin-sdk/cli/lib/externals.mjs";
import { isBuiltInFeatureId } from "../src/backend/features/list";

let out = "";
beforeAll(async () => {
  out = fs.mkdtempSync(path.join(os.tmpdir(), "phone-frames-"));
  for (const id of frameIds()) await buildPhoneFrame(id, path.join(out, id));
}, 60_000);
afterAll(() => fs.rmSync(out, { recursive: true, force: true }));

const read = (id: string, file: string) =>
  fs.readFileSync(path.join(out, id, file), "utf8");

describe("phone frames", () => {
  it("covers the two pages phones open from core", () => {
    expect(frameIds()).toEqual(["alerts", "homepage"]);
    expect(frameIds().every((id) => isBuiltInFeatureId(id))).toBe(true);
  });

  it.each(["alerts", "homepage"])("builds the %s page", (id) => {
    const js = read(id, "frontend.js");
    expect(js).toMatch(/export \{[^}]*\bactivate\b/);
    expect(js).toContain(`registerTab(`);
    // The phone brings these itself; anything else has to be in the bundle.
    const imports = [...js.matchAll(/^import .*?from "([^"]+)";$/gm)];
    expect(imports.length).toBeGreaterThan(0);
    for (const [, name] of imports) expect(FRONTEND_EXTERNALS).toContain(name);
    expect(read(id, "frontend.css")).toContain("{");
    expect(JSON.parse(read(id, "locales/en.json"))).toHaveProperty("nav");
    expect(
      fs.existsSync(path.join(out, id, "locales/translated/de_DE.json")),
    ).toBe(true);
    expect(fs.existsSync(path.join(out, id, "frontend.js.map"))).toBe(false);
  });
});
