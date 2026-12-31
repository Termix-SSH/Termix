import type { Readable } from "node:stream";
import { LineBudget } from "./line-budget.js";

/** A line without an end is passed on in pieces of this size. */
const MAX_LINE = 64 * 1024;

/**
 * Lines a minute that go on to core from the process that holds the plugin's
 * pipes. More than core logs, so core still says that some were dropped, but
 * not so many that they hold up what other plugins send on the same channel.
 */
export const FORWARDED_LINES_PER_MINUTE = 1000;

/**
 * Calls `emit` with every line of a process's output, the last one too, or
 * with a set number a minute.
 */
export function readLines(
  stream: Readable | null | undefined,
  emit: (line: string) => void,
  perMinute = Infinity,
): void {
  if (!stream) return;
  const budget = new LineBudget(perMinute, () => {});
  let rest = "";
  const send = (line: string) => {
    const text = line.replace(/\r$/, "");
    if (text && budget.take()) emit(text);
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
