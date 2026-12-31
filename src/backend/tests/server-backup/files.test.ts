import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { freeBytes } from "../../server-backup/files.js";

describe("freeBytes", () => {
  it("measures the disk of a folder that is not made yet", () => {
    const missing = path.join(os.tmpdir(), "termix-not-made", "backups");
    const free = freeBytes(missing);
    expect(Number.isFinite(free)).toBe(true);
    expect(free).toBeGreaterThan(0);
  });
});
