import type { SnippetReorderUpdate } from "./repository.js";

export function extractSnippetReorderUpdates(
  body: unknown,
): SnippetReorderUpdate[] | null {
  const snippets = (body as { snippets?: unknown } | null | undefined)
    ?.snippets;
  return Array.isArray(snippets) ? (snippets as SnippetReorderUpdate[]) : null;
}
