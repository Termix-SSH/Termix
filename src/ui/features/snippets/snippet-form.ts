import { parseHostFilter, type Snippet } from "./types";

export interface SnippetFormValues {
  name: string;
  content: string;
  description: string;
  folder: string;
  isNote: boolean;
  hostIds: number[];
}

/** Each field with its label in the editor. */
export const SNIPPET_LABELS: Record<string, string> = {
  name: "nameLabel",
  description: "descriptionLabel",
  folder: "folderLabel",
  isNote: "typeLabel",
  content: "commandLabel",
  hostIds: "targetHostsLabel",
};
export const SNIPPET_FIELDS = Object.keys(
  SNIPPET_LABELS,
) as (keyof SnippetFormValues)[];

export function snippetFormValues(
  snippet: Snippet | null,
  defaultFolder?: string,
): SnippetFormValues {
  return {
    name: snippet?.name ?? "",
    content: snippet?.content ?? "",
    description: snippet?.description ?? "",
    folder: snippet?.folder ?? defaultFolder ?? "",
    isNote: snippet?.isNote ?? false,
    hostIds: parseHostFilter(snippet?.hostFilter),
  };
}
