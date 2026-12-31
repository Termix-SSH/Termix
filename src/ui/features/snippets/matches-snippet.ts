import type { Snippet } from "@/features/snippets/types";

export function matchesSnippet(snippet: Snippet, query: string): boolean {
  return (
    snippet.name.toLowerCase().includes(query) ||
    (snippet.description ?? "").toLowerCase().includes(query) ||
    snippet.content.toLowerCase().includes(query) ||
    (snippet.folder ?? "").toLowerCase().includes(query)
  );
}
