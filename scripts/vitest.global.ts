import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const NAMES = ["TMPDIR", "TMP", "TEMP"];

/** One temp folder per run, so what tests leave behind goes with it. */
export default function setup(): (() => void) | void {
  // Every project calls this, the first one makes the folder.
  if (process.env.TERMIX_TEST_TMP) return;
  const saved = NAMES.map((name) => process.env[name]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tmx-test-"));
  // As open as /tmp, which the file access tests rely on.
  fs.chmodSync(dir, 0o755);
  process.env.TERMIX_TEST_TMP = dir;
  for (const name of NAMES) process.env[name] = dir;
  return () => {
    NAMES.forEach((name, at) => {
      if (saved[at] === undefined) delete process.env[name];
      else process.env[name] = saved[at];
    });
    delete process.env.TERMIX_TEST_TMP;
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // Windows can still hold a file open.
    }
  };
}
