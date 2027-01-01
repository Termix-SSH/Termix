import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseFeed } from "../../../features/homepage/feed-parse.js";
import { openApp } from "../../../features/import-export/importers/open.js";
import {
  checkKdf,
  makeMasterKey,
} from "../../../features/secret-sources/bitwarden/vault-crypto.js";

/** How long the main thread was stuck at most while the work ran. */
async function longestPause(work: Promise<unknown>): Promise<number> {
  let longest = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  }, 5);
  await work.catch(() => {});
  clearInterval(timer);
  return Math.max(longest, performance.now() - last);
}

describe("files made to be slow", () => {
  let dir: string;
  let script: URL;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "termix-import-"));
    const outfile = join(dir, "worker.cjs");
    await build({
      entryPoints: [
        fileURLToPath(
          new URL(
            "../../../features/import-export/importers/worker.ts",
            import.meta.url,
          ),
        ),
      ],
      bundle: true,
      platform: "node",
      format: "cjs",
      outfile,
      logLevel: "error",
    });
    script = pathToFileURL(outfile);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("stops one that takes too long and keeps the server free", async () => {
    const endless = join(dir, "endless.cjs");
    writeFileSync(endless, "for (;;);");
    const read = openApp(
      { files: [{ name: "x", content: "x" }], format: null },
      pathToFileURL(endless),
      1000,
    );
    const pause = longestPause(read);
    await expect(read).rejects.toThrow("The file took too long to read");
    expect(await pause).toBeLessThan(700);
  });

  it("still reads a normal file, and says why one can't be read", async () => {
    const config = "Host web\n  HostName 10.0.0.5\n";
    const parsed = await openApp(
      { files: [{ name: "config", content: config }], format: null },
      script,
    );
    expect(parsed.format).toBe("sshconfig");
    expect(parsed.hosts[0].ip).toBe("10.0.0.5");
    await expect(
      openApp(
        { files: [{ name: "x", content: "hello" }], format: null },
        script,
      ),
    ).rejects.toMatchObject({ code: "unknownFormat" });
  });
});

it("reads a feed with a flood of links in one pass", () => {
  const start = performance.now();
  const [item] = parseFeed(`<item>${"<link>".repeat(60_000)}</item>`);
  expect(item.link).toBe("");
  expect(performance.now() - start).toBeLessThan(500);
});

describe("vault servers that ask for slow key derivation", () => {
  it("refuses more than the official clients allow", () => {
    const slow = /too slow/;
    expect(() => checkKdf({ kdf: 0, iterations: 2_000_000_000 })).toThrow(slow);
    const argon = { kdf: 1, iterations: 3, memory: 64, parallelism: 4 };
    expect(() => checkKdf(argon)).not.toThrow();
    for (const more of [
      { iterations: 1000 },
      { memory: 100_000 },
      { parallelism: 500 },
    ]) {
      expect(() => checkKdf({ ...argon, ...more })).toThrow(slow);
    }
  });

  it("makes the key off the main thread", async () => {
    const key = makeMasterKey("pw", "a@example.com", {
      kdf: 0,
      iterations: 2_000_000,
    });
    expect(await longestPause(key)).toBeLessThan(200);
  });
});
