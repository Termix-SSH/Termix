import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Parser } from "../../../../../features/remote-desktop/engine/protocol.js";
import {
  bytesSource,
  FIRST_WINDOW,
  openFileSource,
  OutgoingFiles,
} from "../../../../../features/remote-desktop/engine/worker/outgoing.js";
import type { Output } from "../../../../../features/remote-desktop/engine/worker/output.js";

const BLOB = 6048;

function setup() {
  const parser = new Parser();
  const sent: { opcode: string; args: string[] }[] = [];
  const closeStream = vi.fn();
  const files = new OutgoingFiles({
    to: (_user: string, data: string) => sent.push(...parser.receive(data)),
    closeStream,
  } as unknown as Output);
  const blobs = () => sent.filter((i) => i.opcode === "blob");
  /** Answers everything that is out, as one round trip. */
  const answer = () => {
    const before = answered;
    answered = blobs().length;
    for (let i = before; i < answered; i++) files.ack("me", 1, 0);
  };
  let answered = 0;
  return { files, sent, blobs, answer, closeStream };
}

describe("OutgoingFiles", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sends every byte once, then the end", () => {
    const { files, sent, blobs, answer, closeStream } = setup();
    const bytes = Buffer.from(Array.from({ length: 700_000 }, (_, i) => i));
    files.begin("me", 1, bytesSource(bytes));
    while (sent.at(-1)?.opcode !== "end") answer();
    const got = blobs().map((i) => Buffer.from(i.args[1], "base64"));
    expect(Buffer.concat(got).equals(bytes)).toBe(true);
    expect(closeStream).toHaveBeenCalledExactlyOnceWith(1);
    expect(files.ack("me", 1, 0)).toBe(false);
  });

  it("has more on its way on a quick connection and less on a slow one", () => {
    const { files, blobs, answer } = setup();
    files.begin("me", 1, bytesSource(Buffer.alloc(100 * 1024 * 1024)));
    expect(blobs()).toHaveLength(FIRST_WINDOW);
    let before = 0;
    const round = (ms: number) => {
      vi.advanceTimersByTime(ms);
      before = blobs().length;
      answer();
      return blobs().length - before;
    };
    for (let i = 0; i < 10; i++) round(50);
    expect(round(50)).toBe(128);
    for (let i = 0; i < 12; i++) round(5000);
    expect(round(5000)).toBeLessThan(16);
    for (let i = 0; i < 10; i++) round(50);
    expect(round(50)).toBe(128);
  });

  it("waits for the page when asked to", () => {
    const { files, blobs } = setup();
    files.begin("me", 1, bytesSource(Buffer.alloc(BLOB)), { wait: true });
    expect(blobs()).toEqual([]);
    files.ack("someone else", 1, 0);
    expect(blobs()).toEqual([]);
    files.ack("me", 1, 0);
    expect(blobs()).toHaveLength(1);
  });

  it("closes the source when it is refused, dropped or nobody is left", () => {
    const { files } = setup();
    const sources = [1, 2, 3, 4].map((stream) => {
      const close = vi.fn();
      const size = 10 * 1024 * 1024;
      const read = (_at: number, length: number) => Buffer.alloc(length);
      files.begin(stream === 4 ? "other" : "me", stream, { size, read, close });
      return close;
    });
    files.ack("me", 1, 519);
    files.drop(2);
    expect(sources.map((c) => c.mock.calls.length)).toEqual([1, 1, 0, 0]);
    files.leave("me");
    expect(sources.map((c) => c.mock.calls.length)).toEqual([1, 1, 1, 0]);
    files.close();
    expect(sources.map((c) => c.mock.calls.length)).toEqual([1, 1, 1, 1]);
  });

  it("ends a source that fails or is shorter than it said", async () => {
    const { files, sent } = setup();
    files.begin("me", 1, {
      size: 10,
      read: () => {
        throw new Error("gone");
      },
    });
    files.begin("me", 2, { size: 10, read: async () => null });
    await vi.runAllTimersAsync();
    expect(sent.map((i) => [i.opcode, i.args[0]])).toEqual([
      ["end", "1"],
      ["end", "2"],
    ]);
  });
});

describe("openFileSource", () => {
  it("never touches a file that got its number after it closed", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-outgoing-"));
    try {
      const file = path.join(dir, "mine");
      fs.writeFileSync(file, "mine");
      const source = openFileSource(fs.openSync(file, "r"), 4);
      expect(source.read(0, 4).toString()).toBe("mine");
      source.close?.();

      const readSync = vi.spyOn(fs, "readSync").mockReturnValue(1);
      const closeSync = vi.spyOn(fs, "closeSync").mockReturnValue();
      expect(() => source.read(0, 4)).toThrow("closed");
      source.close?.();
      expect(readSync).not.toHaveBeenCalled();
      expect(closeSync).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      fs.rmSync(dir, { recursive: true });
    }
  });
});
