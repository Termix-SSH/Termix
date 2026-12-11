import { describe, expect, it, vi } from "vitest";
import {
  PLUGIN_OOM_SCORE_ADJ,
  preferOomKill,
} from "../../../plugins/sandbox/oom-score.js";

describe("preferOomKill", () => {
  it("raises the plugin process score on Linux", () => {
    const write = vi.fn();
    expect(preferOomKill(42, write, "linux")).toBe(true);
    expect(write).toHaveBeenCalledWith("/proc/42/oom_score_adj", "500");
    expect(PLUGIN_OOM_SCORE_ADJ).toBeGreaterThan(0);
  });

  it("does nothing elsewhere or without a pid", () => {
    const write = vi.fn();
    expect(preferOomKill(42, write, "darwin")).toBe(false);
    expect(preferOomKill(undefined, write, "linux")).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it("never throws when the kernel refuses", () => {
    const write = vi.fn(() => {
      throw new Error("EACCES");
    });
    expect(preferOomKill(42, write, "linux")).toBe(false);
  });

  it("works on a real child process", async () => {
    if (process.platform !== "linux") return;
    const { spawn } = await import("node:child_process");
    const fs = await import("node:fs");
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 5000)"]);
    await new Promise((resolve) => child.once("spawn", resolve));
    try {
      expect(preferOomKill(child.pid)).toBe(true);
      expect(
        fs.readFileSync(`/proc/${child.pid}/oom_score_adj`, "utf8").trim(),
      ).toBe("500");
    } finally {
      child.kill();
    }
  });
});
