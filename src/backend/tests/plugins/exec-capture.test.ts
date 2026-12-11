import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CAPTURE_STDERR_BYTES,
  execCaptureFile,
  hostIdOf,
  recordExec,
} from "../../plugins/exec-capture.js";

const entry = {
  plugin: "demo",
  hostId: 4,
  command: "uname -a",
  code: 0,
  stderr: "",
  ms: 12,
  via: "exec" as const,
};

describe("exec capture", () => {
  const saved = process.env.TERMIX_LAB_EXEC_CAPTURE;
  afterEach(() => {
    if (saved === undefined) delete process.env.TERMIX_LAB_EXEC_CAPTURE;
    else process.env.TERMIX_LAB_EXEC_CAPTURE = saved;
  });

  it("is off without the variable", () => {
    delete process.env.TERMIX_LAB_EXEC_CAPTURE;
    expect(execCaptureFile()).toBeNull();
    process.env.TERMIX_LAB_EXEC_CAPTURE = "  ";
    expect(execCaptureFile()).toBeNull();
    expect(() => recordExec(entry)).not.toThrow();
  });

  it("appends one JSON line per command and trims stderr", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exec-capture-"));
    const file = path.join(dir, "exec.jsonl");
    process.env.TERMIX_LAB_EXEC_CAPTURE = file;
    recordExec(entry);
    recordExec({
      ...entry,
      code: 127,
      stderr: "x".repeat(CAPTURE_STDERR_BYTES + 50),
      via: "channel",
    });
    const lines = fs
      .readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ plugin: "demo", hostId: 4, code: 0 });
    expect(typeof lines[0].at).toBe("string");
    expect(lines[1].stderr).toHaveLength(CAPTURE_STDERR_BYTES);
    expect(lines[1].via).toBe("channel");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("never throws when the file cannot be written", () => {
    process.env.TERMIX_LAB_EXEC_CAPTURE = "/nonexistent/dir/exec.jsonl";
    expect(() => recordExec(entry)).not.toThrow();
  });

  it("reads a host id from a number or a host object", () => {
    expect(hostIdOf(7)).toBe(7);
    expect(hostIdOf({ id: 9, ip: "10.0.0.1" })).toBe(9);
    expect(hostIdOf({ ip: "10.0.0.1" })).toBeNull();
    expect(hostIdOf(null)).toBeNull();
    expect(hostIdOf(1.5)).toBeNull();
  });
});
