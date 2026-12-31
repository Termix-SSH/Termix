import { describe, expect, it, vi } from "vitest";
import {
  chunkedSource,
  chunkEnd,
} from "@/features/session-recording/player/byte-source";

const MB = 1024 * 1024;

const served = () =>
  vi.fn(async (start: number, end: number) =>
    Uint8Array.from({ length: end - start }, (_, i) => (start + i) % 251),
  );

describe("the bytes of a recording", () => {
  it("come in whole parts, with the next one early", async () => {
    const size = 3 * MB + 10;
    const fetchBytes = served();
    const source = chunkedSource(size, fetchBytes);
    const bytes = await source.read(5, 9);
    expect([...bytes]).toEqual([5, 6, 7, 8]);
    expect(fetchBytes.mock.calls).toEqual([
      [0, MB],
      [MB, 2 * MB],
    ]);
    await source.read(10, 20);
    expect(fetchBytes).toHaveBeenCalledTimes(2);
  });

  it("join across parts and stop at the end", async () => {
    const size = MB + 10;
    const source = chunkedSource(size, served());
    const bytes = await source.read(MB - 2, MB + 100);
    expect(bytes.length).toBe(12);
    expect(bytes[2]).toBe(MB % 251);
    expect((await source.read(size, size + 5)).length).toBe(0);
    expect(chunkEnd(MB - 1)).toBe(MB);
    expect(chunkEnd(MB)).toBe(2 * MB);
  });

  it("are asked for again after a failure", async () => {
    const fetchBytes = served();
    fetchBytes.mockRejectedValueOnce(new Error("offline"));
    const source = chunkedSource(10, fetchBytes);
    await expect(source.read(0, 5)).rejects.toThrow("offline");
    expect((await source.read(0, 5)).length).toBe(5);
  });

  it("keep only the newest parts in memory", async () => {
    const size = 40 * MB;
    const fetchBytes = vi.fn(async () => new Uint8Array(MB));
    const source = chunkedSource(size, fetchBytes);
    for (let i = 0; i < 40; i++) await source.read(i * MB, i * MB + 1);
    fetchBytes.mockClear();
    await source.read(0, 1);
    expect(fetchBytes).toHaveBeenCalled();
    fetchBytes.mockClear();
    await source.read(39 * MB, 39 * MB + 1);
    expect(fetchBytes).not.toHaveBeenCalled();
  });
});
