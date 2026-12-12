import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  describePluginFrontend,
  MOBILE_FRAME_DIR,
  resolvePluginAsset,
} from "../../plugins/assets.js";
import { builtInFeatureDir } from "../../features/list.js";

let root = "";
let feature: {
  id: string;
  dir: string;
  manifest: never;
  source: "builtin";
};

function write(relative: string, content: string) {
  const file = path.join(root, "alerts", relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "mobile-frame-"));
  write("index.js", "export async function start() {}");
  write("hub.js", "secret()");
  write(`${MOBILE_FRAME_DIR}/frontend.js`, "export function activate() {}");
  write(`${MOBILE_FRAME_DIR}/frontend.css`, ".a{}");
  write(`${MOBILE_FRAME_DIR}/locales/en.json`, "{}");
  write(`${MOBILE_FRAME_DIR}/locales/translated/de_DE.json`, "{}");
  feature = {
    id: "alerts",
    dir: path.join(root, "alerts"),
    manifest: { id: "alerts", version: "27.1.0" } as never,
    source: "builtin",
  };
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("built-in features with a phone frame", () => {
  it("lists the frame files but keeps the web on core's bundle", () => {
    const info = describePluginFrontend(feature);
    expect(info).toMatchObject({
      frontend: true,
      css: true,
      builtIn: true,
      frontendIsolation: "page",
    });
    expect(info.assetVersion).toMatch(/^[0-9a-f]{12}$/);
    expect(info.locales).toEqual(["de_DE", "en"]);
  });

  it("serves only files inside the frame folder", () => {
    const frame = path.join(feature.dir, MOBILE_FRAME_DIR);
    expect(resolvePluginAsset(feature, "frontend.js")).toBe(
      path.join(frame, "frontend.js"),
    );
    expect(resolvePluginAsset(feature, "frontend.css")).toBe(
      path.join(frame, "frontend.css"),
    );
    expect(resolvePluginAsset(feature, "locales/translated/de_DE.json")).toBe(
      path.join(frame, "locales", "translated", "de_DE.json"),
    );
    expect(resolvePluginAsset(feature, "../hub.js")).toBeNull();
    expect(resolvePluginAsset(feature, "../index.js")).toBeNull();
    expect(resolvePluginAsset(feature, "locales/../../hub.js")).toBeNull();
    expect(resolvePluginAsset(feature, "_themes/x.css")).toBeNull();
  });

  it("serves nothing for a feature without one", () => {
    const plain = { ...feature, id: "totp", dir: path.join(root, "totp") };
    expect(describePluginFrontend(plain)).toMatchObject({
      frontend: true,
      css: false,
      assetVersion: null,
      builtIn: true,
    });
    expect(resolvePluginAsset(plain, "frontend.js")).toBeNull();
  });

  it.each(["alerts", "homepage"])("ships the %s frame with core", (id) => {
    const dir = path.join(
      path.dirname(builtInFeatureDir(id)),
      id,
      MOBILE_FRAME_DIR,
    );
    expect(fs.existsSync(path.join(dir, "frontend.js"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "frontend.css"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "locales", "en.json"))).toBe(true);
  });
});
