import type { Recording } from "@/types/session-recording/api";
import type { ByteSource } from "@/features/session-recording/player/byte-source";

export const recording = (over: Partial<Recording> = {}): Recording => ({
  id: 7,
  hostId: 1,
  userId: "u1",
  username: "ann",
  target: "web-1",
  startedAt: new Date(2026, 11, 22, 14, 5).toISOString(),
  endedAt: new Date(2026, 11, 22, 14, 7).toISOString(),
  duration: 120,
  protocol: "ssh",
  format: "asciicast",
  cutShort: null,
  sha256: null,
  hold: false,
  encrypted: true,
  sizeBytes: 2048,
  recordingPath: "stored",
  ...over,
});

export const bytesOf = (text: string) => new TextEncoder().encode(text);

export const sourceOf = (text: string): ByteSource => {
  const bytes = bytesOf(text);
  return {
    size: bytes.length,
    read: async (start, end) => bytes.slice(start, end),
  };
};

/** One instruction the way a desktop recording holds it. */
export const instruction = (...elements: Array<string | number>) =>
  `${elements.map((each) => `${[...String(each)].length}.${each}`).join(",")};`;

export const cast = (...rows: Array<[number, string, string]>) =>
  [{ version: 2, width: 80, height: 24 }, ...rows]
    .map((row) => JSON.stringify(row))
    .join("\n") + "\n";
