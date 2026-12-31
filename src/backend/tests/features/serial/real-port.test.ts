import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { build, type Plugin } from "esbuild";
import { expect, it } from "vitest";

/** Recording needs a database, which this process has none of. */
const withoutRecording: Plugin = {
  name: "without-recording",
  setup(build) {
    build.onLoad({ filter: /session-recording\/terminal\.ts$/ }, () => ({
      contents: `
        const off = { output() {}, input() {}, resize() {}, end: async () => {} };
        export const recordSocketTerminal = async () => off;
        export const setRecording = async () => {};
      `,
    }));
  },
};

/**
 * The real serialport library with a pty as the device. In its own process,
 * because serialport crashes in the worker threads vitest uses.
 */
it.runIf(process.platform === "linux")(
  "carries both ways and shows at once what the device sends on its own",
  async () => {
    const root = process.cwd();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "serial-"));
    const file = path.join(dir, "child.mjs");
    try {
      await build({
        entryPoints: [
          path.join(
            root,
            "src/backend/tests/features/serial/real-port-child.ts",
          ),
        ],
        outfile: file,
        bundle: true,
        platform: "node",
        format: "esm",
        external: ["serialport", "node-pty"],
        plugins: [withoutRecording],
      });
      // So the child finds the packages of this checkout.
      fs.symlinkSync(
        path.join(root, "node_modules"),
        path.join(dir, "node_modules"),
      );
      const { stdout } = await promisify(execFile)(process.execPath, [file], {
        env: { ...process.env, ELECTRON_EMBEDDED: "true" },
        timeout: 15_000,
      });
      expect(JSON.parse(stdout)).toEqual({
        types: "connected",
        device: expect.stringContaining("show\r"),
        late: [],
      });
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  },
  30_000,
);
