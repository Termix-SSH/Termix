import { describe, expect, it } from "vitest";
import {
  KEYFRAME_OPCODE,
  readInstructions,
} from "../../../../types/session-recording/guacamole.js";
import { createIndexes } from "../../../features/session-recording/seek.js";
import { encode } from "../../../features/remote-desktop/engine/protocol.js";

const plain = (data: string, step = 11) => {
  const bytes = Buffer.from(data);
  return {
    size: bytes.length,
    reads: 0,
    async *read(start = 0, end = bytes.length) {
      this.reads++;
      for (let at = start; at < end; at += step) {
        yield bytes.subarray(at, Math.min(at + step, end));
      }
    },
  };
};

const index = (data: string, format = "guacamole") =>
  createIndexes()(1, format, plain(data));

const blob = (stream: number, flags: number, size = 40) =>
  encode(
    "blob",
    stream,
    Buffer.concat([Buffer.from([flags]), Buffer.alloc(size, 7)]).toString(
      "base64",
    ),
  );

describe("reading instructions", () => {
  it("follows characters of any width by their byte offsets", () => {
    const data = `${encode("name", "é漢😀")}${encode("sync", 5)}`;
    const { instructions, rest } = readInstructions(Buffer.from(data), 100);
    expect(rest).toBe(0);
    expect(instructions.map(({ opcode, args }) => [opcode, ...args])).toEqual([
      ["name", "é漢😀"],
      ["sync", "5"],
    ]);
    expect(instructions[1].start).toBe(instructions[0].end);
    expect(instructions[1].end).toBe(100 + Buffer.byteLength(data));
  });

  it("leaves a cut off instruction for the next read", () => {
    const data = Buffer.from(encode("sync", 5) + encode("blob", 1, "QUJD"));
    for (let cut = 0; cut < data.length; cut++) {
      const { instructions, rest } = readInstructions(data.subarray(0, cut));
      const read = instructions.at(-1)?.end ?? 0;
      expect(read + rest).toBe(cut);
    }
  });

  it("stops at damage and keeps what came before it", () => {
    for (const bad of ["4.sync,x.1;", "4.sync-1.1;", "9999999999.a;"]) {
      const { instructions, damaged } = readInstructions(
        Buffer.from(encode("sync", 5) + bad),
      );
      expect([bad, damaged, instructions.length]).toEqual([bad, true, 1]);
    }
  });
});

describe("where a player can start", () => {
  it("is at every full picture of a desktop", async () => {
    const start = encode("size", 0, 10, 10) + encode("sync", 1000);
    const drawn = encode("rect", 0, 0, 0, 1, 1) + encode("sync", 4000);
    const data =
      start +
      drawn +
      encode(KEYFRAME_OPCODE) +
      encode("size", 0, 10, 10) +
      encode("sync", 4100);
    expect(await index(data)).toEqual({
      startMs: 1000,
      durationMs: 3100,
      sizeBytes: data.length,
      points: [{ at: 3000, offset: (start + drawn).length }],
    });
  });

  it("is at every key frame of RustDesk video, after what came once", async () => {
    const size = encode("size", 0, 1920, 1080);
    const video = encode("video", 3, 0, "video/x-termix-rustdesk;codec=vp9");
    const cursor =
      encode("size", -1, 16, 16) +
      encode("img", 4, 12, -1, "image/png", 0, 0) +
      blob(4, 1) +
      encode("end", 4) +
      encode("cursor", 0, 0, -1, 0, 0, 16, 16);
    const head = size + video + cursor;
    // A key frame in two blobs, then one that builds on it, then a new key.
    const first = blob(3, 1) + blob(3, 3) + encode("sync", 100);
    const next = blob(3, 2) + encode("sync", 600);
    const { points, durationMs } = await index(
      head + first + next + blob(3, 3) + encode("sync", 900),
    );
    expect(durationMs).toBe(800);
    const before = [
      [0, size.length],
      [(size + video).length, head.length],
      [size.length, (size + video).length],
    ];
    expect(points).toEqual([
      { at: 0, offset: head.length, before },
      { at: 500, offset: (head + first + next).length, before },
    ]);
  });

  it("takes other video as it is", async () => {
    const data =
      encode("video", 3, 0, "video/webm") + blob(3, 3) + encode("sync", 5);
    expect((await index(data)).points).toEqual([]);
  });

  it("keeps what came before damage", async () => {
    const data = `${encode("sync", 1)}${encode("sync", 51)}oops`;
    expect((await index(data)).durationMs).toBe(50);
  });
});

describe("how long a terminal recording is", () => {
  const line = (at: number) => `[${at},"o","x"]\n`;

  it("comes from its end", async () => {
    expect((await index(line(1) + line(61.5), "asciicast")).durationMs).toBe(
      61_500,
    );
    expect((await index("", "asciicast")).durationMs).toBe(0);
  });

  it("goes on while only the pointer moves", async () => {
    const file =
      encode("sync", 1000) +
      encode("mouse", 5, 5, 0, 9000) +
      encode("mouse", 5, 5);
    expect((await index(file)).durationMs).toBe(8000);
  });

  it("is still found when the last event is a huge one", async () => {
    const huge = `[7,"o","${"y".repeat(300 * 1024)}"]\n`;
    const recording = plain(line(1) + huge, 64 * 1024);
    const { durationMs } = await createIndexes()(1, "asciicast", recording);
    expect(durationMs).toBe(7000);
  });
});

it("reads a file once, until it grows", async () => {
  const indexes = createIndexes();
  const recording = plain(encode("sync", 1));
  await indexes(1, "guacamole", recording);
  await indexes(1, "guacamole", recording);
  expect(recording.reads).toBe(1);
  await indexes(1, "guacamole", { ...recording, size: 999 });
  await indexes(2, "guacamole", recording);
  expect(recording.reads).toBe(2);
});
