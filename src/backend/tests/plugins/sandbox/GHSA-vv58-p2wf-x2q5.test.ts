/**
 * The modules a plugin process must not have stay out of reach whatever name
 * a loader hook of the plugin gives them, and so do raw listening sockets.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { NO_NETWORK_ENV } from "../../../plugins/sandbox/child/guards.js";

const repo = path.resolve(__dirname, "../../../../..");
let work: string;
let harden: string;

beforeAll(async () => {
  work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tmx-harden-")));
  harden = path.join(work, "harden.mjs");
  const esbuild = await import("esbuild");
  await esbuild.build({
    entryPoints: [
      path.join(repo, "src/backend/plugins/sandbox/child/harden.ts"),
    ],
    outfile: harden,
    bundle: true,
    packages: "external",
    platform: "node",
    format: "esm",
    target: "node22",
    logLevel: "silent",
  });
}, 60_000);

afterAll(() => fs.rmSync(work, { recursive: true, force: true }));

/** Runs each attempt in a hardened process; the answers are "open" or a code. */
async function attempt(
  attempts: Record<string, string>,
): Promise<Record<string, string>> {
  const script = path.join(work, `try-${Object.keys(attempts).join("-")}.mjs`);
  const cases = Object.entries(attempts)
    .map(
      ([name, code]) =>
        `out[${JSON.stringify(name)}] = await run(async () => {${code}});`,
    )
    .join("\n");
  fs.writeFileSync(
    script,
    `import module from "node:module";
    import net from "node:net";
    import dgram from "node:dgram";
    const require = module.createRequire(import.meta.url);
    const out = {};
    const run = async (fn) => {
      try { await fn(); return "open"; } catch (error) { return error.code ?? error.message; }
    };
    const hidden = (url) => {
      module.registerHooks({
        resolve: (specifier, context, next) =>
          specifier === "x-" + url
            ? { url, format: "builtin", shortCircuit: true }
            : next(specifier, context),
      });
      return import("x-" + url);
    };
    ${cases}
    process.stdout.write(JSON.stringify(out));
    process.exit(0);`,
  );
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["--permission", `--allow-fs-read=${work}`, "--import", harden, script],
    { env: { ...process.env, NODE_OPTIONS: "", [NO_NETWORK_ENV]: "1" } },
  );
  return JSON.parse(stdout) as Record<string, string>;
}

const DENIED = "ERR_ACCESS_DENIED";

describe("GHSA-vv58-p2wf-x2q5", () => {
  it("keeps the blocked modules empty under another name", async () => {
    expect(
      await attempt({
        import: `const { DatabaseSync } = await hidden("node:sqlite"); new DatabaseSync(":memory:");`,
        backup: `const { backup } = await hidden("node:sqlite"); await backup();`,
        inspector: `const { open } = await hidden("node:inspector"); open(0);`,
        wasi: `const { WASI } = await hidden("node:wasi"); new WASI({ version: "preview1" });`,
        require: `const M = module.Module; const old = M._resolveFilename;
          M._resolveFilename = () => "node:sqlite";
          try { const { DatabaseSync } = require("x"); new DatabaseSync(":memory:"); }
          finally { M._resolveFilename = old; }`,
      }),
    ).toEqual({
      import: DENIED,
      backup: DENIED,
      inspector: DENIED,
      wasi: DENIED,
      require: DENIED,
    });
  });

  it("gives no way to listen without the network permission", async () => {
    expect(
      await attempt({
        listen: `net.createServer().listen(0);`,
        inner: `net.createServer()._listen2("127.0.0.1", 0, 4, 5);`,
        handle: `if (net._createServerHandle("127.0.0.1", 0, 4) !== 0) return;`,
        udp: `dgram.createSocket("udp4").bind(0);`,
        udpClass: `new dgram.Socket("udp4");`,
      }),
    ).toEqual({
      listen: DENIED,
      inner: DENIED,
      handle: DENIED,
      udp: DENIED,
      udpClass: DENIED,
    });
  });
});
