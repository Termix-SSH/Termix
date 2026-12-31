/** No plugin reads a file core keeps one of its own secrets in. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readPluginEnvFile } from "../../plugins/env-files.js";
import { CORE_ONLY_ENV } from "../../plugins/sandbox/launcher/policy.js";

let root: string;
let coreFile: string;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "tmx-core-file-"));
  coreFile = path.join(root, "value");
  fs.writeFileSync(coreFile, "value");
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const read = (name: string, env: Record<string, string>) =>
  readPluginEnvFile(
    { id: "demo", env: [{ name, description: "x", file: true }] } as never,
    name,
    env,
  );

/** Every NAME_FILE variable for a key, secret or token the backend names. */
function fileVarsInCode(): string[] {
  const names = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "tests") walk(file);
      } else if (entry.name.endsWith(".ts")) {
        const text = fs.readFileSync(file, "utf8");
        for (const [name] of text.matchAll(
          /\b[A-Z][A-Z_]*(?:KEY|SECRET|TOKEN)_FILE\b/g,
        )) {
          names.add(name);
        }
        for (const [, name] of text.matchAll(/loadSecret\("([A-Z_]+)"\)/g)) {
          names.add(`${name}_FILE`);
        }
      }
    }
  };
  walk("src/backend");
  return [...names];
}

describe("GHSA-gmmj-mgc7-6mj2", () => {
  it.each([
    "DATABASE_KEY_FILE",
    "DATABASE_KEY_PREVIOUS_FILE",
    "INTERNAL_AUTH_TOKEN_FILE",
    "METRICS_TOKEN_FILE",
    "ENCRYPTION_KEY_FILE",
    "JWT_SECRET_FILE",
  ])("refuses %s by name and by path", async (name) => {
    await expect(read(name, { [name]: coreFile })).rejects.toThrow(
      /Termix's own variables/,
    );
    await expect(
      read("MY_FILE", { MY_FILE: coreFile, [name]: coreFile }),
    ).rejects.toThrow(/Termix's own files/);
  });

  it("covers the file of everything only core may see", async () => {
    for (const name of [...CORE_ONLY_ENV].map((n) => `${n}_FILE`)) {
      await expect(
        read("MY_FILE", { MY_FILE: coreFile, [name]: coreFile }),
        name,
      ).rejects.toThrow(/Termix's own files/);
    }
  });

  it("knows every such file the backend reads", () => {
    const known = [...CORE_ONLY_ENV].map((name) => `${name}_FILE`);
    const found = fileVarsInCode();
    expect(found).toContain("DATABASE_KEY_FILE");
    expect(found.filter((name) => !known.includes(name))).toEqual([]);
  });

  it("still reads the plugin's own file", async () => {
    expect(await read("MY_FILE", { MY_FILE: coreFile })).toMatchObject({
      text: "value",
    });
  });
});
