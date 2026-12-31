/**
 * Requests to the cloud APIs. Every address is built here from a fixed host,
 * and nothing a cloud answers ends up in an error or a log.
 */

import type { PluginFetch } from "../../../plugins/sdk/backend.js";
import { readTextLimited } from "../../../utils/read-limited.js";
import { SourceError } from "../../../hosts/sources/types.js";
import type { SourceMessage } from "../../../../types/host-sources.js";

const TIMEOUT_MS = 30_000;
const MAX_ANSWER_BYTES = 20 * 1024 * 1024;
const MAX_PAGES = 200;
const REGION = /^[a-z0-9]+(-[a-z0-9]+)+$/;
/** What a wrong key looks like at the clouds that answer it with a 400. */
const BAD_KEY =
  /AccessDenied|UnrecognizedClient|InvalidClientTokenId|InvalidSignature|IncompleteSignature|ExpiredToken|MissingAuthenticationToken|invalid_client|invalid_grant|unauthorized_client/;
/** AWS says it is throttling with a 400 or a 503, never a 429. */
const THROTTLED = /RequestLimitExceeded|Throttling/;

export function cloudError(
  name: string,
  params?: SourceMessage["params"],
): SourceError {
  return new SourceError(`features.cloud-providers.errors.${name}`, params);
}

interface Answer {
  text: string;
  headers: Headers;
  json<T>(): T;
}

export type Call = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
) => Promise<Answer>;

function parse<T>(text: string): T {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // JSON.parse quotes the text it fails on.
    throw cloudError("badAnswer");
  }
  if (!value || typeof value !== "object") throw cloudError("badAnswer");
  return value as T;
}

async function readText(response: Response, stop?: AbortSignal) {
  try {
    return await readTextLimited(response, MAX_ANSWER_BYTES);
  } catch {
    stop?.throwIfAborted();
    throw cloudError("unreachable");
  }
}

export function createCall(fetch: PluginFetch, stop?: AbortSignal): Call {
  return async (url, init = {}) => {
    stop?.throwIfAborted();
    const late = AbortSignal.timeout(TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        timeoutMs: TIMEOUT_MS,
        signal: stop ? AbortSignal.any([stop, late]) : late,
      });
    } catch {
      stop?.throwIfAborted();
      throw cloudError("unreachable");
    }
    if (!response.ok) {
      const { status } = response;
      const reason =
        status === 400 || status === 503 ? await readText(response, stop) : "";
      await response.body?.cancel().catch(() => {});
      const refused =
        status === 401 ||
        status === 403 ||
        (status === 400 && BAD_KEY.test(reason));
      if (refused) throw cloudError("refused");
      if (status === 429 || THROTTLED.test(reason)) {
        throw cloudError("rateLimited");
      }
      throw cloudError("status", { status });
    }
    const text = await readText(response, stop);
    return { text, headers: response.headers, json: () => parse(text) };
  };
}

/** A list the answer must have. One without it is not an empty account. */
export function listOf<T>(value: T[] | null | undefined): T[] {
  if (!Array.isArray(value)) throw cloudError("badAnswer");
  return value;
}

/**
 * Follows `next` until there is none. A list with too many pages fails, since
 * a cut off one would look like machines that are gone.
 */
export async function paged<T, Next = string>(
  step: (next: Next | null) => Promise<{
    items: T[];
    next: Next | null | undefined;
  }>,
): Promise<T[]> {
  const all: T[] = [];
  let next: Next | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await step(next);
    for (const item of result.items) all.push(item);
    if (!result.next) return all;
    next = result.next;
  }
  throw cloudError("tooMany");
}

/** A next page link the cloud gave, only when it leads back to the same API. */
export function sameOrigin(
  link: string | null | undefined,
  first: string,
): string | null {
  if (!link) return null;
  if (!URL.canParse(link) || new URL(link).origin !== new URL(first).origin) {
    throw cloudError("badAnswer");
  }
  return link;
}

export function splitList(value: string | undefined): string[] {
  return [...new Set((value ?? "").split(/[\s,]+/).filter(Boolean))];
}

/** Regions become part of a host name, so nothing else may get through. */
export function regionList(value: string | undefined): string[] {
  const regions = splitList(value?.toLowerCase());
  for (const region of regions) checkRegion(region);
  return regions;
}

export function checkRegion(region: string): string {
  if (region.length > 40 || !REGION.test(region)) {
    throw cloudError("badRegion", { region: region.slice(0, 40) });
  }
  return region;
}

export function isPrivateIpv4(ip: string): boolean {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|169\.254\.)/.test(
    ip,
  );
}

/** {env: "prod"} as "env:prod", the way the other clouds write tags. */
export function labelsToTags(
  labels: Record<string, string> | null | undefined,
): string[] {
  return Object.entries(labels ?? {}).map(([key, value]) =>
    value ? `${key}:${value}` : key,
  );
}

export function stateOf(
  value: string | undefined,
  running: string,
  ...stopped: string[]
): "running" | "stopped" | "other" {
  if (value === running) return "running";
  return value && stopped.includes(value) ? "stopped" : "other";
}
