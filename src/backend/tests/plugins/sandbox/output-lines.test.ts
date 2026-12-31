import { PassThrough } from "node:stream";
import { finished } from "node:stream/promises";
import { describe, expect, it } from "vitest";
import { readLines } from "../../../plugins/sandbox/output-lines.js";

async function linesOf(chunks: string[]): Promise<string[]> {
  const stream = new PassThrough();
  const lines: string[] = [];
  readLines(stream, (line) => lines.push(line));
  for (const chunk of chunks) stream.write(chunk);
  stream.end();
  await finished(stream);
  return lines;
}

describe("the output of a plugin process", () => {
  it("comes in lines however the text arrives", async () => {
    expect(await linesOf(["on", "e\r\ntw", "o\n\nthree\n"])).toEqual([
      "one",
      "two",
      "three",
    ]);
  });

  it("keeps the last line, which often holds the reason of a crash", async () => {
    expect(await linesOf(["start\n", "fatal: no memory"])).toEqual([
      "start",
      "fatal: no memory",
    ]);
  });

  it("passes on a line without an end in pieces", async () => {
    const lines = await linesOf(
      Array.from({ length: 40 }, () => "x".repeat(4096)),
    );
    expect(lines.join("")).toHaveLength(40 * 4096);
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThan(80 * 1024);
  });

  it("passes on a set number of lines a minute", async () => {
    const stream = new PassThrough();
    const lines: string[] = [];
    readLines(stream, (line) => lines.push(line), 3);
    stream.end("line\n".repeat(10_000));
    await finished(stream);
    expect(lines).toHaveLength(3);
  });

  it("does nothing without a stream", () => {
    expect(() => readLines(null, () => {})).not.toThrow();
  });
});
