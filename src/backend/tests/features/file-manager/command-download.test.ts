import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  isPermissionDenied,
  pipeCommandDownload,
} from "../../../features/file-manager/command-download.js";
import type { Flow } from "../../../features/file-manager/speed-limit.js";

class FakeChannel extends EventEmitter {
  stderr = new EventEmitter();
  written: string[] = [];
  write(data: string) {
    this.written.push(data);
    return true;
  }
  pause() {}
  resume() {}
  destroy() {}
}

function fakeRes() {
  const res = Object.assign(new EventEmitter(), {
    headers: new Map<string, string>(),
    chunks: [] as Buffer[],
    setHeader: vi.fn((k: string, v: string) => res.headers.set(k, v)),
    write: vi.fn((chunk: Buffer) => {
      res.chunks.push(chunk);
      return true;
    }),
    end: vi.fn(),
    status: vi.fn(() => res),
    json: vi.fn(),
    destroy: vi.fn(),
    headersSent: false,
    locals: {} as Record<string, unknown>,
  });
  return res;
}

const flow = {
  take: () => undefined,
  close: () => {},
} as unknown as Flow;
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Runs a download that ends with `code` after `out` and `err`. */
async function run(
  end: { out?: string; err?: string; code?: number | null; signal?: string },
  options: Partial<Parameters<typeof pipeCommandDownload>[2]> = {},
) {
  const stream = new FakeChannel();
  const res = fakeRes();
  pipeCommandDownload(stream as never, res as never, {
    flow,
    connected: () => true,
    ...options,
  });
  if (end.err) stream.stderr.emit("data", Buffer.from(end.err));
  if (end.out) stream.emit("data", Buffer.from(end.out));
  stream.emit("close", end.code, end.signal);
  await settle();
  await settle();
  return { stream, res };
}

describe("pipeCommandDownload", () => {
  it("streams output and sends stdin", async () => {
    const { stream, res } = await run(
      { out: "hello", code: 0 },
      { stdin: "pw\n" },
    );
    expect(stream.written).toEqual(["pw\n"]);
    expect(Buffer.concat(res.chunks).toString()).toBe("hello");
    expect(res.end).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  it("answers 403 with needsSudo when cat is refused", async () => {
    const { res } = await run({
      err: "cat: /etc/shadow: Permission denied",
      code: 1,
    });
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      error: "Permission denied",
      needsSudo: true,
    });
  });

  it("says when the sudo password is wrong", async () => {
    const { res } = await run(
      { err: "Sorry, try again.\n", code: 1 },
      { stdin: "bad\n" },
    );
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ sudoFailed: true, needsSudo: true }),
    );
  });

  it("sends an empty file when there is nothing to read", async () => {
    const { res } = await run({ code: 0 });
    expect(res.end).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  it.each([
    ["the program failed", { code: 1 }, {}],
    ["the program was killed", { code: null, signal: "KILL" }, {}],
    ["the connection was lost", {}, { connected: () => false }],
  ])("cuts the download off when %s", async (_why, end, options) => {
    const after = await run({ out: "half", ...end }, options);
    expect(after.res.destroy).toHaveBeenCalled();
    expect(after.res.end).not.toHaveBeenCalled();
    const before = await run(end, options);
    expect(before.res.status).toHaveBeenCalledWith(500);
  });

  it("takes output without an exit code from a host that sends none", async () => {
    const { res } = await run({ out: "all of it" });
    expect(res.end).toHaveBeenCalled();
    expect(res.destroy).not.toHaveBeenCalled();
  });

  it("ends a partial archive and marks it", async () => {
    const { res } = await run(
      { out: "zip", code: 18 },
      { isPartial: (code) => code === 18 },
    );
    expect(res.end).toHaveBeenCalled();
    expect(res.locals.partial).toBe(true);
  });
});

describe("isPermissionDenied", () => {
  it("knows the SFTP code and the message", () => {
    expect(isPermissionDenied({ code: 3 })).toBe(true);
    expect(isPermissionDenied(new Error("Permission denied"))).toBe(true);
    expect(isPermissionDenied(new Error("No such file"))).toBe(false);
  });
});
