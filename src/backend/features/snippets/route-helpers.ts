import type { Request, Response } from "express";
import { extractSecretNames } from "../../../types/snippets/variables.js";
import { isNonEmptyString } from "../../utils/values.js";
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

/** What is wrong with the fields of a snippet in a request body, or null. */
export function snippetFieldError(
  body: Record<string, unknown>,
): string | null {
  const { name, content, description, folder, order, isNote } = body;
  const blank = (value: unknown) =>
    value !== undefined && !isNonEmptyString(value);
  if (blank(name) || blank(content)) return "Name and content are required";
  const optionalText = (value: unknown) =>
    value === undefined || value === null || typeof value === "string";
  if (!optionalText(description) || !optionalText(folder)) {
    return "The description and folder must be text";
  }
  if (order !== undefined && !Number.isInteger(order)) {
    return "The order must be a whole number";
  }
  if (isNote !== undefined && typeof isNote !== "boolean") {
    return "isNote must be true or false";
  }
  return null;
}

/**
 * When a share ends, as ISO text so it compares. Null for never, undefined
 * for something that is no date.
 */
function shareExpiry(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

type ShareInput = { expiresAt: string | null } & (
  | { targetType: "user"; targetUserId: string }
  | { targetType: "role"; targetRoleId: number }
);

/** Who a snippet is shared with and until when, or why the body is no good. */
export function readShare(
  body: Record<string, unknown> | undefined,
): { error: string } | ShareInput {
  const { targetType, targetUserId, targetRoleId, expiresAt } = body ?? {};
  const expiry = shareExpiry(expiresAt);
  if (targetType !== "user" && targetType !== "role") {
    return { error: "targetType must be user or role" };
  }
  if (targetType === "user" && !isNonEmptyString(targetUserId)) {
    return { error: "targetUserId is required" };
  }
  if (targetType === "role" && typeof targetRoleId !== "number") {
    return { error: "targetRoleId is required" };
  }
  if (expiry === undefined) return { error: "expiresAt must be a date" };
  return targetType === "user"
    ? { targetType, targetUserId: String(targetUserId), expiresAt: expiry }
    : { targetType, targetRoleId: Number(targetRoleId), expiresAt: expiry };
}

/** A linked desktop keeps copies of what others share under your own id. */
export function isOwnSnippet(snippet: object, userId: string): boolean {
  const row = snippet as { userId?: string; sharedSource?: string | null };
  return row.userId === userId && !row.sharedSource;
}
