import { describe, expect, it } from "vitest";
import { WebmWriter } from "@/features/session-recording/export/webm";

interface Element {
  id: number;
  start: number;
  body: Uint8Array;
}

/** Reads the elements at one level. Ids are 1 to 4 bytes, lengths always 8. */
function elements(bytes: Uint8Array): Element[] {
  const found: Element[] = [];
  for (let at = 0; at < bytes.length;) {
    const start = at;
    const idLength = Math.clz32(bytes[at]) - 23;
    let id = 0;
    for (let i = 0; i < idLength; i++) id = id * 256 + bytes[at++];
    expect(bytes[at++]).toBe(1);
    let length = 0;
    for (let i = 0; i < 7; i++) length = length * 256 + bytes[at++];
    found.push({ id, start, body: bytes.slice(at, at + length) });
    at += length;
  }
  return found;
}
const value = (body: Uint8Array) => body.reduce((sum, b) => sum * 256 + b, 0);
const child = (body: Uint8Array, id: number) =>
  elements(body).find((each) => each.id === id)!.body;

describe("the WebM writer", () => {
  it("writes a file whose index points at its clusters", async () => {
    const writer = new WebmWriter({ codec: "V_VP9", width: 640, height: 360 });
    const frame = (at: number, key: boolean, byte: number) =>
      writer.add({ at, key, bytes: new Uint8Array([byte, byte]) });
    frame(0, true, 1);
    frame(300, false, 2);
    // Too early for a new cluster.
    frame(1000, true, 3);
    frame(6000, true, 4);
    const file = writer.finish(7000);
    expect(file.type).toBe("video/webm");

    const top = elements(new Uint8Array(await file.arrayBuffer()));
    expect(top.map(({ id }) => id)).toEqual([0x1a45dfa3, 0x18538067]);
    const segment = top[1].body;
    const parts = elements(segment);
    const clusters = parts.filter(({ id }) => id === 0x1f43b675);
    expect(clusters.map(({ body }) => value(child(body, 0xe7)))).toEqual([
      0, 6000,
    ]);

    const blocks = elements(clusters[0].body).filter(({ id }) => id === 0xa3);
    expect(blocks.map(({ body }) => [...body])).toEqual([
      [0x81, 0, 0, 0x80, 1, 1],
      [0x81, 1, 44, 0, 2, 2],
      [0x81, 3, 232, 0x80, 3, 3],
    ]);

    const cues = elements(child(segment, 0x1c53bb6b)).map(({ body }) => [
      value(child(body, 0xb3)),
      value(child(child(body, 0xb7), 0xf1)),
    ]);
    expect(cues).toEqual(
      clusters.map(({ start }, index) => [[0, 6000][index], start]),
    );
    const video = child(child(child(segment, 0x1654ae6b), 0xae), 0xe0);
    expect([value(child(video, 0xb0)), value(child(video, 0xba))]).toEqual([
      640, 360,
    ]);
  });
});
