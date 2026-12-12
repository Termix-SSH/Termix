import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import type { SnippetRepository } from "./repository.js";
export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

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

export function actor(ctx: PluginContext): string {
  // Core's plugin router authenticates every request and runs it as that user.
  return ctx.currentActor() as string;
}

export function logError(
  ctx: PluginContext,
  message: string,
  error: unknown,
  operation: string,
): void {
  ctx.log.error(
    `${message} (${operation})`,
    error instanceof Error ? error : new Error(String(error)),
  );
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
