import type { SnippetRepository } from "./repository.js";

/** Only string values from a request's inputValues reach the command. */
export function stringValues(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

export function paramId(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value === undefined ? NaN : parseInt(value, 10);
}

export function sortSnippets<
  T extends { folder: string | null; order: number; updatedAt: string },
>(a: T, b: T): number {
  const aFolder = a.folder || "";
  const bFolder = b.folder || "";

  if (!aFolder && bFolder) return -1;
  if (aFolder && !bFolder) return 1;
  if (aFolder !== bFolder) return aFolder.localeCompare(bFolder);
  if (a.order !== b.order) return a.order - b.order;

  return b.updatedAt.localeCompare(a.updatedAt);
}

export async function getAccessibleSnippet(
  repo: SnippetRepository,
  snippetId: number,
  userId: string,
) {
  const owned = await repo.findOwnedById(userId, snippetId);
  if (owned) return owned;

  const roleIds = await repo.listUserRoleIds(userId);
  return repo.findAccessibleSharedSnippet(snippetId, userId, roleIds);
}
