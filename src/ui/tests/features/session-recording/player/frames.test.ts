import { describe, expect, it } from "vitest";
import {
  desktopParser,
  FrameReader,
  parseTerminal,
  parseText,
} from "@/features/session-recording/player/frames";
import { bytesOf, cast, instruction, sourceOf } from "../sample";

describe("terminal frames", () => {
  it("have a time, an end and a kind", () => {
    const file = cast([0.5, "o", "hi"], [1, "i", "x"], [2, "r", "100x30"]);
    const { frames, rest } = parseTerminal(bytesOf(file), 0, true);
    expect(rest).toBe(0);
    expect(frames.map(({ at, active, data }) => [at, active, data])).toEqual([
      [0, false, { type: "size", cols: 80, rows: 24 }],
      [500, true, { type: "output", text: "hi" }],
      [2000, false, { type: "size", cols: 100, rows: 30 }],
    ]);
    expect(frames.at(-1)!.end).toBe(file.length);
  });

  it("leave a cut off line for later, and step over damage", () => {
    const file = `${cast([1, "o", "a"])}{broken\n[2,"o"]\n[3,"o","b`;
    const { frames, rest } = parseTerminal(bytesOf(file), 100, false);
    expect(frames).toHaveLength(2);
    expect(rest).toBe('[3,"o","b'.length);
    expect(parseTerminal(bytesOf(file), 100, true).frames).toHaveLength(2);
  });

  it("show an old text recording in one go", () => {
    const { frames } = parseText(bytesOf("a\nb\r\nc"), 0, true);
    expect(frames[0].data).toEqual({ type: "output", text: "a\r\nb\r\nc" });
  });
});

describe("remote desktop frames", () => {
  const parse = desktopParser(1000);
  const read = (file: string, last = true) => parse(bytesOf(file), 0, last);

  it("end with a sync, and quiet ones don't count as activity", () => {
    const file =
      instruction("size", 0, 10, 10) +
      instruction("sync", 1000) +
      instruction("key", 1, 97) +
      instruction("sync", 1500);
    const { frames } = read(file);
    expect(frames.map(({ at, active }) => [at, active])).toEqual([
      [0, true],
      [500, false],
    ]);
    expect(frames[1].end).toBe(file.length);
  });

  it("move the pointer at its own time between frames only", () => {
    const { frames } = read(
      instruction("sync", 1000) +
        instruction("mouse", 5, 5, 0, 1200) +
        instruction("rect", 0, 0, 0, 1, 1) +
        instruction("mouse", 6, 6, 0, 1300) +
        instruction("sync", 1400),
    );
    expect(frames.map(({ at }) => at)).toEqual([0, 200, 400]);
    expect(frames[2].data).toHaveLength(3);
  });

  it("keep an unfinished frame for later, or play it at the end", () => {
    const whole = instruction("sync", 1000);
    const file = whole + instruction("rect", 0, 0, 0, 1, 1);
    expect(read(file, false)).toMatchObject({
      rest: file.length - whole.length,
    });
    expect(read(file, true).frames).toHaveLength(2);
  });
});

describe("reading frames in order", () => {
  it("goes on over parts and finds one ahead without taking it", async () => {
    const rows = Array.from(
      { length: 50 },
      (_, i) =>
        [i, "o", `${"x".repeat(60_000)}${i}`] as [number, string, string],
    );
    const reader = new FrameReader(sourceOf(cast(...rows)), parseTerminal);
    await reader.fill();
    expect(reader.done).toBe(false);
    const found = await reader.find(({ at }) => at === 40_000);
    expect(found?.at).toBe(40_000);
    let count = 0;
    for (;;) {
      const frame = reader.peek();
      if (!frame) {
        if (await reader.fill()) continue;
        break;
      }
      expect(reader.take()).toBe(frame);
      count++;
    }
    expect(count).toBe(51);
    expect(await reader.find(() => true)).toBeNull();
  });

  it("stops at damage", async () => {
    const file = `${instruction("sync", 5)}zz;${instruction("sync", 9)}`;
    const reader = new FrameReader(sourceOf(file), desktopParser(0));
    await reader.fill();
    expect(reader.take()?.at).toBe(5);
    expect(reader.done).toBe(true);
  });
});
