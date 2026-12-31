import { addressListError, readAddressList } from "../http/address-list.js";
import {
  API_KEY_SCOPES,
  DEFAULT_KEY_DAYS,
  DEFAULT_KEY_SCOPES,
  FULL_ACCESS_SCOPE,
} from "../operations/key-scopes.js";

export interface ApiKeyInput {
  name: string;
  expiresAt: string | null;
  /** Null is a key that may do everything. */
  scopes: string[] | null;
  hostIds: number[] | null;
  autoApprove: boolean;
  allowedAddresses: string[] | null;
}

/** What is wrong with a request for a key. */
export class ApiKeyInputError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

function readExpiry(value: unknown): string | null {
  if (value === undefined) {
    return new Date(
      Date.now() + DEFAULT_KEY_DAYS * 24 * 60 * 60 * 1000,
    ).toISOString();
  }
  if (value === null || value === "never") return null;
  const parsed = new Date(value as string);
  if (isNaN(parsed.getTime())) {
    throw new ApiKeyInputError("Invalid expiresAt date");
  }
  if (parsed <= new Date()) {
    throw new ApiKeyInputError("expiresAt must be in the future");
  }
  return parsed.toISOString();
}

function readScopes(value: unknown): string[] | null {
  if (value === undefined || value === null) return [...DEFAULT_KEY_SCOPES];
  const known = [...API_KEY_SCOPES, FULL_ACCESS_SCOPE] as string[];
  if (
    !Array.isArray(value) ||
    value.some((scope) => !known.includes(String(scope)))
  ) {
    throw new ApiKeyInputError("Unknown API key scope");
  }
  const picked = [...new Set(value as string[])];
  if (!picked.includes(FULL_ACCESS_SCOPE)) {
    return picked.length > 0 ? picked : [...DEFAULT_KEY_SCOPES];
  }
  if (picked.length > 1) {
    throw new ApiKeyInputError("full can't be combined with other scopes");
  }
  return null;
}

function readAddresses(value: unknown): string[] | null {
  const input = readAddressList(value ?? []);
  const problem = addressListError(input);
  if (problem) throw new ApiKeyInputError(problem, "INVALID_ADDRESS");
  return input?.addresses.length ? input.addresses : null;
}

/** Reads a request for a new key. Throws an ApiKeyInputError. */
export function readApiKeyInput(
  body: Record<string, unknown>,
  options: { actionsOnly: boolean },
): ApiKeyInput {
  const { name, hostIds } = body;
  if (typeof name !== "string" || !name.trim()) {
    throw new ApiKeyInputError("name is required");
  }
  const expiresAt = readExpiry(body.expiresAt);
  const scopes = readScopes(body.scopes);
  const autoApprove = body.autoApprove === true;

  // Only the gate checks these, so they go on keys that reach nothing else.
  const actionsOnly = !!scopes?.every((s) => s.startsWith("operations:"));
  if (options.actionsOnly && (body.scopes == null || !actionsOnly)) {
    throw new ApiKeyInputError("Only keys limited to actions can be made here");
  }
  if ((hostIds != null || autoApprove) && !actionsOnly) {
    throw new ApiKeyInputError(
      "hostIds and autoApprove need a key limited to actions",
    );
  }
  if (
    hostIds != null &&
    !(Array.isArray(hostIds) && hostIds.every(Number.isInteger))
  ) {
    throw new ApiKeyInputError("hostIds must be host ids");
  }
  return {
    name: name.trim(),
    expiresAt,
    scopes,
    hostIds: (hostIds as number[] | null | undefined) ?? null,
    autoApprove,
    allowedAddresses: readAddresses(body.allowedAddresses),
  };
}
