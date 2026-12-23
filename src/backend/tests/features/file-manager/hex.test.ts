import { describe, expect, it, vi } from "vitest";
import {
  findBytes,
  findParams,
  rangeParams,
  readRange,
  MAX_RANGE,
  type ByteSource,
} from "../../../features/file-manager/hex.js";
import type { TaskHandle } from "../../../features/file-manager/tasks.js";

function memory(data: Buffer): ByteSource {
  return {
    size: data.length,
    read: async (start, length) => data.subarray(start, start + length),
  };
}

async function search(data: Buffer, needle: string, from = 0, step = 4) {
  const events: Array<Record<string, unknown>> = [];
  const task: TaskHandle = {
    signal: new AbortController().signal,
    emit: (event) => events.push(event),
    finish: vi.fn(),
  };
  await findBytes(task, memory(data), Buffer.from(needle), from, step);
  return events;
}

describe("findBytes", () => {
  const data = Buffer.from("0123456789abcdefabc");

  it("finds a match that crosses two reads", async () => {
    expect(await search(data, "345")).toEqual([{ type: "match", offset: 3 }]);
    expect(await search(data, "789abcd")).toEqual([
      { type: "match", offset: 7 },
    ]);
  });

  it("goes on from an offset", async () => {
    expect(await search(data, "abc", 11)).toEqual([
      { type: "match", offset: 16 },
    ]);
    expect(await search(data, "abc", 17)).toEqual([]);
    expect(await search(data, "abc", 100)).toEqual([]);
  });

  it("says how far it is in a large file", async () => {
    const big = Buffer.alloc(40 * 1024 * 1024);
    big.write("needle", 39 * 1024 * 1024);
    const events = await search(big, "needle", 0, 1024 * 1024);
    expect(events.filter((e) => e.type === "progress").length).toBe(2);
    expect(events.at(-1)).toEqual({
      type: "match",
      offset: 39 * 1024 * 1024,
    });
  });
});

describe("parameters", () => {
  it("takes whole numbers and caps the length", () => {
    expect(rangeParams({ offset: "0", length: "10" })).toEqual({
      offset: 0,
      length: 10,
    });
    expect(rangeParams({ offset: "5368709120", length: "9999999" })).toEqual({
      offset: 5368709120,
      length: MAX_RANGE,
    });
    for (const bad of ["-1", "1.5", "x", "", "1e9", "99999999999999999"]) {
      expect(rangeParams({ offset: bad, length: "1" })).toBeNull();
    }
    expect(rangeParams({ offset: "1", length: "0" })).toBeNull();
    expect(rangeParams({ offset: ["1"], length: "1" })).toBeNull();
  });

  it("takes 1 to 256 bytes to find", () => {
    expect(findParams({ from: 3, bytes: "AAE=" })).toEqual({
      from: 3,
      needle: Buffer.from([0, 1]),
    });
    expect(findParams({ from: 0, bytes: "" })).toBeNull();
    expect(
      findParams({ from: 0, bytes: Buffer.alloc(257).toString("base64") }),
    ).toBeNull();
    expect(findParams({ bytes: "AAE=" })).toBeNull();
    expect(findParams({ from: 0, bytes: 5 })).toBeNull();
  });

  it("reads nothing past the end", async () => {
    const source = memory(Buffer.from("abc"));
    expect(await readRange(source, 2, 10)).toEqual({
      size: 3,
      offset: 2,
      data: Buffer.from("c").toString("base64"),
    });
    expect((await readRange(source, 9, 10)).data).toBe("");
  });
});
