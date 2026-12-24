const MAX_LINE = 8192;

/**
 * Cuts very long lines, for text a remote host printed that patterns run over.
 * A JSON line stays whole, a parser that needs all of it reads that.
 */
export function capLines(text: string, max = MAX_LINE): string {
  if (text.length <= max) return text;
  return text
    .split("\n")
    .map((line) =>
      line.length > max && !/^\s{0,20}[[{]/.test(line)
        ? line.slice(0, max)
        : line,
    )
    .join("\n");
}
