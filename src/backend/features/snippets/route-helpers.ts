import type { Request, Response } from "express";
import { extractSecretNames } from "../../../types/snippets/variables.js";
import type { FeatureContext } from "../types.js";
import type { SnippetRepository } from "./repository.js";
import {
  MissingSecretsError,
  recordSecretUse,
  type SecretStore,
} from "./secrets.js";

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

/**
 * The values of the secrets a snippet names, recorded as used. Answers 400 and
 * returns null when one is missing.
 */
export async function secretsForRequest(
  ctx: FeatureContext,
  req: Request,
  res: Response,
  userId: string,
  snippet: { id: number; content: string },
  secrets: SecretStore | undefined,
): Promise<Record<string, string> | null> {
  const names = extractSecretNames(snippet.content);
  if (names.length === 0) return {};
  try {
    const values = secrets ? await secrets.resolve(userId, names) : {};
    await recordSecretUse(ctx, req, names, snippet.id, true);
    return values;
  } catch (err) {
    if (!(err instanceof MissingSecretsError)) throw err;
    await recordSecretUse(ctx, req, names, snippet.id, false);
    res.status(400).json({
      error: err.message,
      code: "MISSING_SECRETS",
      missing: err.names,
    });
    return null;
  }
}

/** A linked desktop keeps copies of what others share under your own id. */
export function isOwnSnippet(snippet: object, userId: string): boolean {
  const row = snippet as { userId?: string; sharedSource?: string | null };
  return row.userId === userId && !row.sharedSource;
}
