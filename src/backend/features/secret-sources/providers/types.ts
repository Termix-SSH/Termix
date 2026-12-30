import type { PluginFetch } from "../../../plugins/sdk/backend.js";
import { readTextLimited } from "../../../utils/read-limited.js";
import type { OpenVault } from "../bitwarden/types.js";

/** What a provider gets to reach its server. */
export interface ProviderSource {
  baseUrl: string;
  /** The stored credential: a token, or JSON for providers with several fields. */
  credential: string;
  allowedPrivateHosts: readonly string[];
  /** The acting user's own unlocked vault, for per-user kinds. */
  vault?: () => Promise<OpenVault>;
}

export interface SecretProvider<Ref = unknown> {
  kind: string;
  /** The reference prefix, as in "op" for op://vault/item/field. */
  scheme: string;
  /** Whether a source of this kind needs a stored credential. */
  needsCredential: boolean;
  /** Each user unlocks it with their own account (see vault-sessions). */
  perUser?: boolean;
  parseReference: (raw: string) => Ref | null;
  resolve: (
    fetch: PluginFetch,
    source: ProviderSource,
    ref: Ref,
  ) => Promise<string>;
  /** Checks the server and credential. Returns a short description of what it found. */
  test: (fetch: PluginFetch, source: ProviderSource) => Promise<string>;
  /** What is in one place of the source. Names and ids, never a secret value. */
  listItems: (
    fetch: PluginFetch,
    source: ProviderSource,
    query: PickQuery,
  ) => Promise<PickItem[]>;
  /** Drops what it keeps in memory, when a source is changed or deleted. */
  forget?: () => void;
  /** The fields of one item, where an item holds more than one secret. */
  listFields?: (
    fetch: PluginFetch,
    source: ProviderSource,
    item: string,
  ) => Promise<PickField[]>;
}

export interface PickQuery {
  /** A folder's path from an earlier answer, or empty for the top. */
  path: string;
  /** Part of a name, or empty for everything. */
  search: string;
}

/** One row in the picker. */
export interface PickItem {
  id: string;
  name: string;
  type: "folder" | "item";
  /** The folder or project it is filed under, only to show. */
  folder: string | null;
  /** Sent back to open a folder or to list an item's fields. */
  path: string;
  /** Set when the item is one secret by itself. */
  reference: string | null;
  /** References to a login's own fields, when it has them. */
  username: string | null;
  password: string | null;
}

export interface PickField {
  name: string;
  reference: string;
}

/** A picker path or id that this source could not have given out. */
export class PickPathError extends Error {}

export function pickItem(
  item: Pick<PickItem, "id" | "name" | "type" | "path"> & Partial<PickItem>,
): PickItem {
  return {
    folder: null,
    reference: null,
    username: null,
    password: null,
    ...item,
  };
}

export function matchesSearch(name: string, search: string): boolean {
  return name.toLowerCase().includes(search.trim().toLowerCase());
}

/** Whether a decoded path part would climb out of the path it is put in. */
export function isDotSegment(part: string): boolean {
  return part === "." || part === "..";
}

export const FETCH_TIMEOUT_MS = 10_000;
/** For the whole answer, where FETCH_TIMEOUT_MS is only the wait for it. */
export const ANSWER_TIMEOUT_MS = 30_000;

/** The credential as JSON fields, or an empty object when it is not JSON. */
export function credentialFields(credential: string): Record<string, string> {
  try {
    const parsed = JSON.parse(credential);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  } catch {
    return {};
  }
}

export function trimBase(baseUrl: string): string {
  return baseUrl.replace(/(?<!\/)\/+$/, "");
}

const MAX_ANSWER_BYTES = 10 * 1024 * 1024;

/**
 * An answer's JSON. JSON.parse quotes the text it fails on, which can be a
 * secret, so its own error never leaves here.
 */
export async function readJson<T>(
  response: Response,
  label: string,
): Promise<T> {
  const text = await readTextLimited(response, MAX_ANSWER_BYTES);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`${label} gave an answer that is not JSON`);
  }
}

/** A JSON request through ctx.fetch that throws on a non 2xx answer. */
export async function requestJson<T>(
  fetch: PluginFetch,
  source: Pick<ProviderSource, "allowedPrivateHosts">,
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    label: string;
  },
): Promise<T> {
  const response = await fetch(url, {
    method: init.method ?? "GET",
    headers: init.headers,
    body: init.body,
    timeoutMs: FETCH_TIMEOUT_MS,
    signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
    allowPrivateHosts: source.allowedPrivateHosts,
  });
  if (!response.ok) {
    throw new Error(`${init.label} failed: HTTP ${response.status}`);
  }
  return readJson<T>(response, init.label);
}

/** Splits "scheme://a/b/c" into its decoded path parts, or null. */
export function referenceParts(raw: string, scheme: string): string[] | null {
  const prefix = `${scheme}://`;
  const value = raw.trim();
  if (!value.toLowerCase().startsWith(prefix)) return null;
  const rest = value.slice(prefix.length).split("?")[0];
  try {
    const parts = rest.split("/").map((part) => decodeURIComponent(part));
    return parts.every((part) => part.length > 0 && !isDotSegment(part))
      ? parts
      : null;
  } catch {
    return null;
  }
}
