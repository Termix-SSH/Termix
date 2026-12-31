import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  tidyCapture,
  tmuxCaptureScript,
} from "../../../features/ssh-terminal/tmux-capture.js";

const hasSh = spawnSync("sh", ["-c", "exit 0"]).status === 0;
const dir = mkdtempSync(join(tmpdir(), "tmux-capture-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

// A stand-in tmux: three clients, %2 used last, and each pane's history.
writeFileSync(
  join(dir, "tmux"),
  [
    "#!/bin/sh",
    'case "$1" in',
    "  list-clients) printf '100 %%1\\n300 %%2\\n200 %%3\\n' ;;",
    '  capture-pane) for a; do t="$a"; done; printf "history of %s\\nline 2   \\n\\n\\n" "$t" ;;',
    "esac",
    "",
  ].join("\n"),
);
chmodSync(join(dir, "tmux"), 0o755);

function run(script: string, path: string): string {
  const out = spawnSync("sh", ["-s"], {
    input: script,
    env: { ...process.env, PATH: path },
  });
  return out.stdout?.toString() ?? "";
}

describe("tmuxCaptureScript (#131)", () => {
  it("reads the whole history of a named session's pane", () => {
    const script = tmuxCaptureScript("it's");
    expect(script).toContain("pane='=it'\\''s:'");
    expect(script).toContain("capture-pane -p -J -S - -E -");
  });

  it("falls back to the client used last", () => {
    expect(tmuxCaptureScript(null)).toContain("list-clients");
    expect(tmuxCaptureScript("(active)")).toContain("list-clients");
  });

  it.runIf(hasSh)("runs against tmux and picks the newest client", () => {
    const path = `${dir}:${process.env.PATH}`;
    expect(tidyCapture(run(tmuxCaptureScript(null), path))).toBe(
      "history of %2\nline 2",
    );
    expect(tidyCapture(run(tmuxCaptureScript("main"), path))).toBe(
      "history of =main:\nline 2",
    );
  });

  it.runIf(hasSh)("prints nothing without tmux", () => {
    const noTmux = `PATH=/nonexistent\n${tmuxCaptureScript(null)}`;
    expect(run(noTmux, process.env.PATH ?? "")).toBe("");
  });
});
