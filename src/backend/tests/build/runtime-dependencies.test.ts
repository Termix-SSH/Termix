import { readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const backend = fileURLToPath(new URL("../..", import.meta.url));
const root = join(backend, "../..");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "tests" ? [] : sources(path);
    }
    return /(?<!\.test|\.d)\.ts$/.test(entry.name) ? [path] : [];
  });
}

/** The package names a file loads at runtime, type imports left out. */
function packages(source: string): string[] {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*(?:import|export) type [^;]*;/gm, "");
  const specifiers = [
    ...code.matchAll(
      /^\s*(?:import|export)\s(?:[^;'"]*?\sfrom\s)?"([^"]+)";|\bawait import\(\s*"([^"]+)"\s*\)/gm,
    ),
  ].map((match) => match[1] ?? match[2]);
  return specifiers
    .filter((name) => !/^(?:\.|\/|node:|virtual:)/.test(name))
    .map((name) =>
      name
        .split("/")
        .slice(0, name.startsWith("@") ? 2 : 1)
        .join("/"),
    );
}

describe("backend packages", () => {
  it("are all installed by a production install", () => {
    const manifest = JSON.parse(
      readFileSync(join(root, "package.json"), "utf8"),
    ) as { dependencies: Record<string, string> };
    const installed = new Set([
      ...Object.keys(manifest.dependencies),
      ...builtinModules,
      // A workspace, linked whatever the install leaves out.
      "@termix-ssh/plugin-sdk",
    ]);
    const missing = sources(backend).flatMap((file) =>
      packages(readFileSync(file, "utf8"))
        .filter((name) => !installed.has(name))
        .map((name) => `${name} (${file.slice(backend.length)})`),
    );
    expect(missing).toEqual([]);
  });

  it("stay in the Docker image", () => {
    const dockerfile = readFileSync(join(root, "docker/Dockerfile"), "utf8");
    // Everything the image deletes from node_modules after the install.
    const [, trimmed] =
      /cd node_modules && \\\n\s*rm -rf ([\s\S]*?) && \\\n/.exec(dockerfile) ?? [];
    const gone = new Set(trimmed.split(/[\s\\]+/));
    expect(gone).toContain("guacamole-common-js");
    // Only the desktop app opens a shell on its own machine.
    gone.delete("node-pty");
    const missing = sources(backend).flatMap((file) =>
      packages(readFileSync(file, "utf8"))
        .filter((name) => gone.has(name) || gone.has(name.split("/")[0]))
        .map((name) => `${name} (${file.slice(backend.length)})`),
    );
    expect(missing).toEqual([]);
  });
});
