import { describe, expect, it } from "vitest";
import {
  BatchReader,
  inspectH264,
  readCommands,
} from "@/features/remote-desktop/rdp-graphics-commands";
import {
  neededArea,
  rectVertices,
} from "@/features/remote-desktop/rdp-graphics-colors";
import { batch, u16, u32, wire } from "./rdp-graphics-wire";

const rect = (left: number, top: number, right: number, bottom: number) => ({
  left,
  top,
  right,
  bottom,
});

describe("readCommands", () => {
  it("reads every command", () => {
    const area = [1, 2, 3, 4].flatMap(u16);
    const points = [...u32(1), ...u16(9), ...u16(8)];
    const data = new Uint8Array([
      ...wire.reset(1920, 1080),
      ...wire.create(1, 64, 32),
      ...wire.map(1, 5, 6, 128, 64),
      ...[5, ...u16(1), 10, 20, 30, ...u32(1), ...area],
      ...[6, ...u16(1), ...u16(2), ...area, ...points],
      ...[7, ...u16(1), ...u16(4), ...area],
      ...[8, ...u16(4), ...u16(1), ...points],
      ...[9, ...u16(4)],
      ...[10, ...u16(1), ...u16(7), ...u16(8), ...u32(2), 0xff, 0xd8],
      ...wire.video(1, 2, [[1, 2, 3, 4]], [0, 0, 1]),
      ...[3, ...u16(1)],
      ...wire.end(77),
    ]);
    const box = rect(1, 2, 3, 4);
    expect(readCommands(data)).toEqual([
      { op: "reset", width: 1920, height: 1080 },
      { op: "create", surface: 1, width: 64, height: 32 },
      { op: "map", surface: 1, x: 5, y: 6, width: 128, height: 64 },
      { op: "fill", surface: 1, color: "#0a141e", rects: [box] },
      { op: "copy", from: 1, to: 2, rect: box, points: [{ x: 9, y: 8 }] },
      { op: "store", surface: 1, slot: 4, rect: box },
      { op: "paint", slot: 4, surface: 1, points: [{ x: 9, y: 8 }] },
      { op: "evict", slot: 4 },
      {
        op: "image",
        surface: 1,
        x: 7,
        y: 8,
        data: new Uint8Array([0xff, 0xd8]),
      },
      {
        op: "video",
        surface: 1,
        view: "chroma2",
        rects: [box],
        data: new Uint8Array([0, 0, 1]),
      },
      { op: "delete", surface: 1 },
      { op: "end", frame: 77 },
    ]);
  });

  it("refuses unknown and cut off commands", () => {
    expect(() => readCommands(new Uint8Array([99]))).toThrow("Unknown");
    expect(() => readCommands(new Uint8Array([12, 1]))).toThrow();
    const cut = [10, ...u16(1), ...u16(0), ...u16(0), ...u32(50), 1];
    expect(() => readCommands(new Uint8Array(cut))).toThrow("Cut off");
  });
});

describe("BatchReader", () => {
  it("puts batches together from any pieces", () => {
    const all = [...batch([1, 2, 3]), ...batch([]), ...batch([4])];
    for (let size = 1; size <= all.length; size++) {
      const reader = new BatchReader();
      const out: number[][] = [];
      for (let at = 0; at < all.length; at += size) {
        const piece = new Uint8Array(all.slice(at, at + size));
        out.push(...reader.push(piece).map((b) => [...b]));
      }
      expect(out).toEqual([[1, 2, 3], [], [4]]);
    }
  });
});

describe("inspectH264", () => {
  it("finds key pictures and their settings", () => {
    const settings = [0, 0, 0, 1, 0x67, 0x64, 0x00, 0x28, 9];
    const key = [0, 0, 1, 0x65, 1, 2];
    expect(inspectH264(new Uint8Array([...settings, ...key]))).toEqual({
      key: true,
      codec: "avc1.640028",
    });
    expect(inspectH264(new Uint8Array([0, 0, 1, 0x41, 1, ...key]))).toEqual({
      key: false,
      codec: null,
    });
    expect(inspectH264(new Uint8Array(3))).toEqual({ key: false, codec: null });
  });
});

describe("colours", () => {
  it("copies only the part of a picture that is needed, on even pixels", () => {
    const parts = [rect(11, 21, 31, 41), rect(5, 30, 7, 51)];
    expect(neededArea("main", parts, 100, 100)).toEqual(rect(4, 20, 32, 52));
    expect(neededArea("main", [rect(0, 0, 999, 999)], 100, 80)).toEqual(
      rect(0, 0, 100, 80),
    );
    // The rest of the colours is spread over whole rows of blocks.
    expect(neededArea("chroma2", parts, 100, 100)).toEqual(
      rect(0, 16, 100, 64),
    );
    expect(neededArea("main", [], 100, 100)).toBeNull();
  });

  it("draws a part as two triangles", () => {
    expect([...rectVertices([rect(1, 2, 3, 4)])]).toEqual([
      1, 2, 3, 2, 1, 4, 1, 4, 3, 2, 3, 4,
    ]);
  });
});
