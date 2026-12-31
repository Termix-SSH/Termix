import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CAPTURE_STDERR_BYTES,
  captureAllExecs,
  execCaptureFile,
  featureFromStack,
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

describe("captureAllExecs", () => {
  const saved = process.env.TERMIX_LAB_EXEC_CAPTURE;
  afterEach(() => {
    if (saved === undefined) delete process.env.TERMIX_LAB_EXEC_CAPTURE;
    else process.env.TERMIX_LAB_EXEC_CAPTURE = saved;
  });

  function fakeClient() {
    const stream = new EventEmitter() as EventEmitter & {
      stderr: EventEmitter;
    };
    stream.stderr = new EventEmitter();
    const proto = {
      config: { host: "10.0.0.5", port: 2222 },
      exec(
        _cmd: string,
        cb: (err: Error | undefined, s: typeof stream) => void,
      ) {
        cb(undefined, stream);
      },
    };
    return { proto, stream };
  }

  it("reads the feature from a stack", () => {
    expect(
      featureFromStack(
        "at x (/app/dist/backend/backend/features/docker/sessions.js:4:1)",
      ),
    ).toBe("docker");
    expect(
      featureFromStack("at x (C:\\app\\features\\host-metrics\\a.js:1:1)"),
    ).toBe("host-metrics");
    expect(featureFromStack("at x (/app/plugins/bridge.js:1:1)")).toBeNull();
  });

  it("does nothing without the variable", () => {
    delete process.env.TERMIX_LAB_EXEC_CAPTURE;
    const { proto } = fakeClient();
    const before = proto.exec;
    expect(captureAllExecs(proto)).toBe(false);
    expect(proto.exec).toBe(before);
  });

  it("records feature calls with code and stderr, and skips other callers", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exec-capture-"));
    const file = path.join(dir, "exec.jsonl");
    process.env.TERMIX_LAB_EXEC_CAPTURE = file;
    const { proto, stream } = fakeClient();
    expect(captureAllExecs(proto)).toBe(true);
    expect(captureAllExecs(proto)).toBe(false);
    const seen: unknown[] = [];
    proto.exec("uname -a", (err, s) => seen.push(err ?? s));
    stream.stderr.emit("data", Buffer.from("sh: bad\n"));
    stream.emit("exit", 2, undefined);
    stream.emit("close");
    expect(seen).toEqual([stream]);
    // This test file is not under features/, so nothing was recorded.
    expect(fs.existsSync(file)).toBe(false);

    const stack = new Error().stack;
    const spy = vi.spyOn(globalThis, "Error").mockImplementation(function (
      this: Error,
    ) {
      return { stack: "at f (/x/features/docker/a.js:1:1)\n" + stack } as Error;
    } as unknown as ErrorConstructor);
    proto.exec("docker ps", () => {});
    spy.mockRestore();
    stream.stderr.emit("data", Buffer.from("sh: docker: not found\n"));
    stream.emit("exit", 127, undefined);
    stream.emit("close");
    const lines = fs
      .readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      plugin: "docker",
      host: "10.0.0.5:2222",
      command: "docker ps",
      code: 127,
      stderr: "sh: docker: not found\n",
    });
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
