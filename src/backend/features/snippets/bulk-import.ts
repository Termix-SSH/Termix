import { isNonEmptyString, isRecord } from "../../utils/values.js";
import type { SnippetRepository } from "./repository.js";

export interface SnippetBulkImportResult {
  snippetsImported: number;
  snippetsSkipped: number;
  snippetsUpdated: number;
  foldersImported: number;
  foldersSkipped: number;
  failed: number;
  errors: string[];
}

type ImportTarget = Pick<
  SnippetRepository,
  "createFolder" | "createSnippet" | "updateSnippet" | "findByNameAndFolder"
>;

const textOrNull = (value: unknown) =>
  typeof value === "string" ? value.trim() || null : null;

/** An export holds the host filter as the JSON text it is stored as. */
function hostFilterOf(value: unknown): unknown {
  if (typeof value !== "string") return value ?? null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

async function importFolder(
  repo: ImportTarget,
  userId: string,
  folder: unknown,
  results: SnippetBulkImportResult,
): Promise<void> {
  if (!isRecord(folder) || !isNonEmptyString(folder.name)) {
    results.failed++;
    results.errors.push("Folder missing name");
    return;
  }
  const created = await repo.createFolder(
    userId,
    folder.name.trim(),
    textOrNull(folder.color),
    textOrNull(folder.icon),
  );
  if (created) results.foldersImported++;
  else results.foldersSkipped++;
}

async function importSnippet(
  repo: ImportTarget,
  userId: string,
  snippet: unknown,
  overwrite: boolean,
): Promise<"invalid" | "skipped" | "updated" | "imported"> {
  if (
    !isRecord(snippet) ||
    !isNonEmptyString(snippet.name) ||
    !isNonEmptyString(snippet.content)
  ) {
    return "invalid";
  }
  const name = snippet.name.trim();
  const folder = textOrNull(snippet.folder);
  const fields = {
    content: snippet.content,
    description: textOrNull(snippet.description),
    hostFilter: hostFilterOf(snippet.hostFilter),
    ...(Number.isInteger(snippet.order)
      ? { order: snippet.order as number }
      : {}),
    // Exports from older versions say nothing, which keeps what is there.
    ...(typeof snippet.isNote === "boolean" ? { isNote: snippet.isNote } : {}),
  };
  const existing = await repo.findByNameAndFolder(userId, name, folder);
  if (!existing) {
    await repo.createSnippet(userId, { ...fields, name, folder });
    return "imported";
  }
  if (!overwrite) return "skipped";
  await repo.updateSnippet(userId, existing.id, fields);
  return "updated";
}

/**
 * Adds what an export holds. A folder that is there is left alone, a snippet
 * of the same name and folder is skipped or written over. One bad entry is
 * counted and the rest go on.
 */
export async function importSnippets(
  repo: ImportTarget,
  userId: string,
  snippets: unknown,
  folders: unknown,
  overwrite: boolean,
): Promise<SnippetBulkImportResult> {
  const results: SnippetBulkImportResult = {
    snippetsImported: 0,
    snippetsSkipped: 0,
    snippetsUpdated: 0,
    foldersImported: 0,
    foldersSkipped: 0,
    failed: 0,
    errors: [],
  };
  for (const folder of Array.isArray(folders) ? folders : []) {
    await importFolder(repo, userId, folder, results);
  }
  const list = Array.isArray(snippets) ? snippets : [];
  for (const [index, snippet] of list.entries()) {
    const outcome = await importSnippet(repo, userId, snippet, overwrite);
    if (outcome === "invalid") {
      results.failed++;
      results.errors.push(
        `Snippet ${index + 1}: name and content are required`,
      );
    } else if (outcome === "imported") results.snippetsImported++;
    else if (outcome === "updated") results.snippetsUpdated++;
    else results.snippetsSkipped++;
  }
  return results;
}
