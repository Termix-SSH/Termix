import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { build } from "esbuild";
import { REMOTE_WORKER_LIMITS } from "../../../features/file-manager/remote-fs/start-worker.js";

/**
 * Tests run from TypeScript, which a worker cannot load, so this bundles the
 * real worker once per test file. Use it from a mock of start-worker.js.
 */
const dir = mkdtempSync(join(tmpdir(), "remote-worker-"));
const file = join(dir, "worker.mjs");
await build({
  entryPoints: [
    fileURLToPath(
      new URL(
        "../../../features/file-manager/remote-fs/worker.ts",
        import.meta.url,
      ),
    ),
  ],
  outfile: file,
  bundle: true,
  platform: "node",
  format: "esm",
  logLevel: "warning",
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
});
process.once("exit", () => rmSync(dir, { recursive: true, force: true }));

export const startBundledWorker = () =>
  new Worker(file, { resourceLimits: REMOTE_WORKER_LIMITS });
