export function anchor(text: string): string;

/** [title, path, [[heading, anchor]]], or null for a page that is not listed. */
export function readPage(
  text: string,
  file: string,
  base: string,
): [string, string, [string, string][]] | null;
