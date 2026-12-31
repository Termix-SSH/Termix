import type { Readable } from "node:stream";

/** A line without an end is passed on in pieces of this size. */
const MAX_LINE = 64 * 1024;

/** Calls `emit` with every line of a process's output, the last one too. */
export function readLines(
  stream: Readable | null | undefined,
  emit: (line: string) => void,
): void {
  if (!stream) return;
  let rest = "";
  const send = (line: string) => {
    const text = line.replace(/\r$/, "");
    if (text) emit(text);
  };
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) send(line);
    if (rest.length >= MAX_LINE) {
      send(rest);
      rest = "";
    }
  });
  stream.once("end", () => {
    send(rest);
    rest = "";
  });
}
