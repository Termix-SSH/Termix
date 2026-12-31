import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { fuzzReport } = require("./fuzz-report.mjs") as {
  fuzzReport: (
    summary: string,
    status: number,
  ) => { ok: boolean; text: string };
};

const passed = '{"name":"ftp-listing","ok":true,"runs":10,"seed":7}\n';
const failed = '{"name":"vnc-updates","ok":false,"runs":3,"seed":12345}\n';

describe("fuzzReport", () => {
  it("shows the seed of what passed", () => {
    const report = fuzzReport(passed, 0);
    expect(report.ok).toBe(true);
    expect(report.text).toContain("ftp-listing: passed, 10 runs, seed 7");
  });

  it("only names what broke, so it can't be made again from the log", () => {
    const report = fuzzReport(passed + failed, 1);
    expect(report.ok).toBe(false);
    expect(report.text).toContain("vnc-updates: FAILED");
    expect(report.text).not.toContain("12345");
  });

  it("fails a run that broke before or between targets", () => {
    expect(fuzzReport("", 0).ok).toBe(false);
    const report = fuzzReport(passed, 137);
    expect(report.ok).toBe(false);
    expect(report.text).toContain("outside a target");
  });
});
