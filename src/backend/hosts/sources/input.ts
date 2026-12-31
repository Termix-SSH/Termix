/** Checks what the Sources form sends before any of it is saved. */

import type { HostSourceRecord } from "../../database/repositories/host-source-repository.js";
import type { SourceField } from "../../../types/host-sources.js";
import { findUsableCredential } from "../usable-credential.js";
import {
  DEFAULT_INTERVAL_MINUTES,
  MAX_INTERVAL_MINUTES,
  MIN_INTERVAL_MINUTES,
} from "./schedule.js";
import type { SourceType } from "./types.js";

/** A 400 with the field it is about. */
export class SourceInputError extends Error {
  constructor(readonly field: string) {
    super(`Check the ${field} field`);
    this.name = "SourceInputError";
  }
}

const AUTH_TYPE = /^[a-z][a-z0-9-]{0,39}$/;
const MAX_TEXT = 1000;
const MAX_LONG_TEXT = 20_000;

function text(value: unknown, field: string, max = 255): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > max) {
    throw new SourceInputError(field);
  }
  return value.trim();
}

function oneOf<T extends string>(
  value: unknown,
  field: string,
  options: readonly T[],
  fallback: T,
): T {
  if (value === undefined || value === null) return fallback;
  if (!options.includes(value as T)) throw new SourceInputError(field);
  return value as T;
}

function fieldValue(field: SourceField, value: unknown): unknown {
  if (field.kind === "switch") return value === true;
  if (field.kind === "host") {
    if (value === undefined || value === null || value === "") return null;
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) throw new SourceInputError(field.key);
    return id;
  }
  const long = field.kind === "textarea" || field.kind === "secret";
  const checked = text(value, field.key, long ? MAX_LONG_TEXT : MAX_TEXT);
  if (
    field.kind === "select" &&
    checked &&
    !field.options?.some((option) => option.value === checked)
  ) {
    throw new SourceInputError(field.key);
  }
  return checked || (field.default ?? "");
}

/**
 * The type's own fields. A secret left empty keeps the saved one, since the
 * form never gets it back.
 */
export function readFields(
  type: Pick<SourceType, "fields">,
  body: Record<string, unknown>,
  saved?: {
    config: Record<string, unknown>;
    secrets: Record<string, string>;
  } | null,
): { config: Record<string, unknown>; secrets: Record<string, string> } {
  const given = (body.config ?? {}) as Record<string, unknown>;
  if (typeof given !== "object" || Array.isArray(given)) {
    throw new SourceInputError("config");
  }
  const config: Record<string, unknown> = {};
  const secrets: Record<string, string> = {};
  // Else someone in the user's session could have a key sent to themselves.
  const sameServer = type.fields.every(
    (field) =>
      !field.bindsSecrets ||
      fieldValue(field, given[field.key]) === saved?.config[field.key],
  );
  const kept = sameServer ? saved?.secrets : undefined;
  for (const field of type.fields) {
    let value = fieldValue(field, given[field.key]);
    if (field.kind === "secret") {
      value = value || kept?.[field.key] || "";
      if (value) secrets[field.key] = value as string;
    } else {
      config[field.key] = value;
    }
    if (field.required && !value) throw new SourceInputError(field.key);
  }
  return { config, secrets };
}

export type SourceSettings = Pick<
  HostSourceRecord,
  | "name"
  | "authType"
  | "credentialId"
  | "username"
  | "folder"
  | "placement"
  | "keepInSync"
  | "intervalMinutes"
  | "onGone"
>;

/** What every source has: the login, the folder and how it is kept in sync. */
export async function readSettings(
  userId: string,
  body: Record<string, unknown>,
): Promise<SourceSettings> {
  const name = text(body.name, "name");
  if (!name) throw new SourceInputError("name");

  const authType = text(body.authType, "authType") || "none";
  // A password or key would have to be saved here; those live in credentials.
  if (!AUTH_TYPE.test(authType) || ["password", "key"].includes(authType)) {
    throw new SourceInputError("authType");
  }
  let credentialId: number | null = null;
  if (authType === "credential") {
    credentialId = Number(body.credentialId);
    if (
      !Number.isInteger(credentialId) ||
      credentialId <= 0 ||
      !(await findUsableCredential(credentialId, userId))
    ) {
      throw new SourceInputError("credentialId");
    }
  }

  const intervalMinutes = Number(
    body.intervalMinutes ?? DEFAULT_INTERVAL_MINUTES,
  );
  if (
    !Number.isInteger(intervalMinutes) ||
    intervalMinutes < MIN_INTERVAL_MINUTES ||
    intervalMinutes > MAX_INTERVAL_MINUTES
  ) {
    throw new SourceInputError("intervalMinutes");
  }

  return {
    name,
    authType,
    credentialId,
    username: text(body.username, "username") || null,
    folder: text(body.folder, "folder", MAX_TEXT) || null,
    placement: oneOf(
      body.placement,
      "placement",
      ["folder", "group", "parent"] as const,
      "folder",
    ),
    keepInSync: body.keepInSync === true,
    intervalMinutes,
    onGone: oneOf(
      body.onGone,
      "onGone",
      ["keep", "tag", "delete"] as const,
      "keep",
    ),
  };
}

export function readPicks(value: unknown): Set<string> | undefined {
  if (value === undefined || value === null) return undefined;
  if (
    !Array.isArray(value) ||
    value.length > 10_000 ||
    value.some((id) => typeof id !== "string" || !id || id.length > 255)
  ) {
    throw new SourceInputError("picks");
  }
  return new Set(value as string[]);
}
