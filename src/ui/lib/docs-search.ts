import index from "./docs-index.json";

/** A docs page as scripts/docs-index.mjs writes it. */
type Page = [string, string, [string, string][]];

export interface DocsHit {
  title: string;
  /** With the heading's anchor when one matched. */
  path: string;
  heading?: string;
}

/**
 * Pages whose title or a heading has every word typed, title matches first.
 * It all happens here, so what people type is sent nowhere.
 */
export function searchDocs(
  query: string,
  limit: number,
  pages = index as unknown as Page[],
): DocsHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.join("").length < 2) return [];
  const has = (text: string) => {
    const lower = text.toLowerCase();
    return words.every((word) => lower.includes(word));
  };
  const titled: DocsHit[] = [];
  const headed: DocsHit[] = [];
  for (const [title, path, headings] of pages) {
    if (has(title)) {
      titled.push({ title, path });
      continue;
    }
    const match = headings.find(([heading]) => has(`${title} ${heading}`));
    if (match)
      headed.push({
        title,
        path: `${path}#${match[1]}`,
        heading: match[0],
      });
  }
  return [...titled, ...headed].slice(0, limit);
}
