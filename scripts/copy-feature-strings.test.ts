import { afterEach, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  localeCandidates,
  readFeatures,
} from "../src/backend/features/strings.js";

const require = createRequire(import.meta.url);
const { target, run } = require("./copy-feature-strings.cjs") as {
  target: string;
  run: (target?: string) => void;
};

const root = path.resolve(__dirname, "..");

function compiledFeaturesDir(): string {
  const config = JSON.parse(
    fs.readFileSync(path.join(root, "tsconfig.node.json"), "utf8"),
  ) as { compilerOptions: { rootDir: string; outDir: string } };
  const { rootDir, outDir } = config.compilerOptions;
  return path.join(
    root,
    outDir,
    path.relative(
      path.join(root, rootDir),
      path.join(root, "src/backend/features"),
    ),
  );
}

let temp: string | null = null;

afterEach(() => {
  if (temp) fs.rmSync(temp, { recursive: true, force: true });
  temp = null;
});

describe("copy-feature-strings", () => {
  it("writes next to the compiled strings module, where it looks last", () => {
    const built = compiledFeaturesDir();
    expect(target).toBe(path.join(built, "locales"));
    expect(localeCandidates(built)).toContain(target);
    expect(localeCandidates(built)).toContain(
      path.join(root, "src/ui/locales"),
    );
  });

  it("reads the live files first when running from source", () => {
    expect(localeCandidates(path.join(root, "src/backend/features"))[0]).toBe(
      path.join(root, "src/ui/locales"),
    );
  });

  it("copies only the features part of each locale", () => {
    temp = fs.mkdtempSync(path.join(os.tmpdir(), "feature-strings-"));
    run(temp);
    const en = JSON.parse(
      fs.readFileSync(path.join(temp, "en.json"), "utf8"),
    ) as Record<string, Record<string, unknown>>;
    expect(Object.keys(en)).toEqual(["features"]);
    expect(Object.keys(en.features)).toEqual(
      expect.arrayContaining(["totp", "webauthn", "host-status"]),
    );
  });

  it("gzips the translations, which the server reads back", () => {
    temp = fs.mkdtempSync(path.join(os.tmpdir(), "feature-strings-"));
    run(temp);
    const file = path.join(temp, "translated", "de_DE.json");
    expect(fs.existsSync(file)).toBe(false);
    expect(readFeatures(file)?.totp).toEqual(
      readFeatures(path.join(root, "src/ui/locales/translated/de_DE.json"))
        ?.totp,
    );
  });
});
