/**
 * The kit is frozen: it never reaches into core's src/ (or anything else in
 * the core repo), so a core change can never change what a plugin frame runs.
 * Every import, mock, glob, CSS import and relative path in the kit has to
 * stay in the kit or name an npm package (the SDK included).
 */

import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const KIT = path.resolve(import.meta.dirname, "..");
const REPO = path.resolve(KIT, "../..");
const SKIP = new Set(["node_modules", "dist", ".vite"]);
const CODE = /\.(?:ts|tsx|mjs|cjs|js)$/;

/** Folders outside the kit a relative path may point at. */
const ALLOWED_OUTSIDE = [
  path.join(REPO, "packages", "plugin-sdk"),
  path.join(REPO, "node_modules"),
  path.join(REPO, "dist", "frame"),
];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** Every module path or relative path a kit file names. */
export function specifiers(file: string, text: string): string[] {
  const found: string[] = [];
  if (CODE.test(file)) {
    const info = ts.preProcessFile(text, true, true);
    for (const ref of info.importedFiles) found.push(ref.fileName);
    for (const ref of info.referencedFiles) found.push(ref.fileName);
    const extra =
      /(?:vi\.(?:mock|doMock|importActual|importMock)|import\.meta\.glob(?:<[^>]*>)?|require|path\.(?:resolve|join)\([^,()]*,)\(?\s*["'`]([^"'`]+)["'`]/g;
    for (const match of text.matchAll(extra)) found.push(match[1]);
  } else if (file.endsWith(".css")) {
    for (const match of text.matchAll(
      /@(?:import|source|plugin|config)\s+["']([^"']+)["']/g,
    )) {
      found.push(match[1]);
    }
  } else if (file.endsWith(".html")) {
    for (const match of text.matchAll(/\s(?:src|href)=["']([^"']+)["']/g)) {
      found.push(match[1]);
    }
  }
  return found;
}

function inside(target: string, dir: string): boolean {
  const rel = path.relative(dir, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Why a specifier in a kit file breaks the boundary, or null when it is fine. */
export function problem(file: string, spec: string): string | null {
  if (/^(?:https?:|data:|#|\/src\/)/.test(spec)) {
    // frame.html loads its entry from the Vite root, which is the kit.
    return spec.startsWith("/src/") &&
      !fs.existsSync(path.join(KIT, spec.slice(1)))
      ? "names a file the kit does not have"
      : null;
  }
  if (spec.startsWith("@/")) return null;
  if (spec.startsWith("/")) return "absolute path";
  if (!spec.startsWith(".")) return null;
  const target = path.resolve(path.dirname(file), spec);
  if (inside(target, KIT)) return null;
  if (ALLOWED_OUTSIDE.some((dir) => inside(target, dir))) return null;
  return `reaches ${path.relative(REPO, target)}`;
}

describe("plugin kit boundary", () => {
  it("imports nothing outside the kit but npm packages", () => {
    const problems: string[] = [];
    for (const file of walk(KIT)) {
      if (!/\.(?:ts|tsx|mjs|cjs|js|css|html)$/.test(file)) continue;
      // This file names core paths on purpose, as examples to refuse.
      if (file === import.meta.filename) continue;
      const text = fs.readFileSync(file, "utf8");
      for (const spec of specifiers(file, text)) {
        const why = problem(file, spec);
        if (why) problems.push(`${path.relative(KIT, file)}: ${spec} (${why})`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("refuses a path into core's src", () => {
    const file = path.join(KIT, "src", "ui", "plugin-frame", "frame-boot.tsx");
    expect(problem(file, "../../../../../src/ui/lib/utils")).toBe(
      "reaches src/ui/lib/utils",
    );
    expect(problem(file, "../lib/utils")).toBeNull();
    expect(problem(file, "@/lib/utils")).toBeNull();
    expect(problem(file, "react")).toBeNull();
    expect(
      specifiers(file, 'const m = await import("../../../../../src/x");'),
    ).toEqual(["../../../../../src/x"]);
    expect(
      specifiers(file, 'vi.mock("../../../../../src/y", () => ({}));'),
    ).toContain("../../../../../src/y");
  });

  it("keeps its aliases inside the kit", () => {
    for (const config of [
      "vite.config.ts",
      "vitest.config.ts",
      "tsconfig.json",
    ]) {
      const text = fs.readFileSync(path.join(KIT, config), "utf8");
      expect(text, config).not.toMatch(/["'`]\.\.\/\.\.\/src\b/);
      expect(text, config).not.toMatch(
        /["'`]\.\.\/\.\.\/(?:electron|scripts)\b/,
      );
    }
  });
});

describe("core and the kit", () => {
  it("core's app code never imports the kit", () => {
    const problems: string[] = [];
    for (const file of walk(path.join(REPO, "src"))) {
      if (!CODE.test(file)) continue;
      // Core's tests may load the kit to check the bridge from both sides.
      if (file.includes(`${path.sep}tests${path.sep}`)) continue;
      const text = fs.readFileSync(file, "utf8");
      for (const spec of specifiers(file, text)) {
        const reaches = spec.startsWith(".")
          ? inside(path.resolve(path.dirname(file), spec), KIT)
          : spec.startsWith("@termix-ssh/plugin-kit");
        if (reaches) problems.push(`${path.relative(REPO, file)}: ${spec}`);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe("core and the SDK", () => {
  it("only src/backend/plugins imports the SDK", () => {
    const PLUGINS = path.join(REPO, "src", "backend", "plugins");
    const SDK = path.join(REPO, "packages", "plugin-sdk");
    const problems: string[] = [];
    for (const file of walk(path.join(REPO, "src"))) {
      if (!CODE.test(file) || inside(file, PLUGINS)) continue;
      // Old plugin builds served as they are to the phone app.
      if (file.includes(`${path.sep}mobile-frame${path.sep}`)) continue;
      // Checks core's frame host against the published bridge contract.
      if (file.endsWith("bridge-contract.test.ts")) continue;
      // Runs the same certificate logins on core's copy and the SDK's.
      if (file.endsWith("ssh-certs.test.ts")) continue;
      const text = fs.readFileSync(file, "utf8");
      for (const spec of specifiers(file, text)) {
        const reaches = spec.startsWith(".")
          ? inside(path.resolve(path.dirname(file), spec), SDK)
          : spec.startsWith("@termix-ssh/plugin-sdk");
        if (reaches) problems.push(`${path.relative(REPO, file)}: ${spec}`);
      }
    }
    expect(problems).toEqual([]);
  }, 30_000);
});

describe("SDK copies in the kit", () => {
  const SDK_SRC = path.join(REPO, "packages", "plugin-sdk", "src");

  /** The kit names SDK siblings by package path, the SDK by relative path. */
  function asKit(text: string): string {
    return text.replace(
      /(["'])\.\/(manifest|desktop)\.js\1/g,
      "$1@termix-ssh/plugin-sdk/$2$1",
    );
  }

  it.each(["frontend.ts", "ssh-options.ts"])(
    "src/sdk/%s matches the SDK source",
    (name) => {
      const sdk = fs.readFileSync(path.join(SDK_SRC, name), "utf8");
      const kit = fs.readFileSync(path.join(KIT, "src", "sdk", name), "utf8");
      // Change both in the same commit: frames run the kit copy.
      expect(kit).toBe(asKit(sdk));
    },
  );
});
