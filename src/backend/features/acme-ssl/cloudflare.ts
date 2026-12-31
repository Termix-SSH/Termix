/** The TXT record that proves the domain, set through Cloudflare's API. */

import { readTextLimited } from "../../utils/read-limited.js";
import { safeOutboundFetch } from "../../network/safe-outbound-fetch.js";
import { AcmeFailure } from "./failure.js";

const API = "https://api.cloudflare.com/client/v4";
const TIMEOUT_MS = 30_000;
const MAX_ANSWER = 1024 * 1024;

export type OutboundFetch = typeof safeOutboundFetch;

interface Answer<T> {
  success?: boolean;
  errors?: Array<{ message?: string }>;
  result: T;
}

async function call<T>(
  fetch: OutboundFetch,
  token: string,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  let response: Response;
  let answer: Answer<T> | null = null;
  try {
    response = await fetch(`${API}${path}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await readTextLimited(response, MAX_ANSWER);
    try {
      answer = JSON.parse(text) as Answer<T>;
    } catch {
      // answered below by its status
    }
  } catch (error) {
    throw new AcmeFailure(
      "cloudflare",
      error instanceof Error ? error.message : null,
    );
  }
  if (response.ok && answer?.success) return answer.result;

  const reason =
    answer?.errors
      ?.map((error) => error.message)
      .filter(Boolean)
      .join("; ")
      .slice(0, 500) || `HTTP ${response.status}`;
  // Cloudflare answers a token it can't read with 400.
  throw new AcmeFailure(
    [400, 401, 403].includes(response.status)
      ? "cloudflareToken"
      : "cloudflare",
    reason,
  );
}

/** The zone holding `name`, found by trying each parent domain. */
async function findZoneId(
  fetch: OutboundFetch,
  token: string,
  name: string,
): Promise<string> {
  const labels = name.split(".");
  for (let i = 0; i < labels.length - 1; i++) {
    const candidate = labels.slice(i).join(".");
    const zones = await call<Array<{ id: string; name: string }>>(
      fetch,
      token,
      `/zones?name=${encodeURIComponent(candidate)}`,
    );
    const zone = zones.find((entry) => entry.name === candidate);
    if (zone) return zone.id;
  }
  throw new AcmeFailure("cloudflareZone");
}

/** Creates the TXT record and returns a function that deletes it. */
export async function createTxtRecord(
  token: string,
  name: string,
  content: string,
  fetch: OutboundFetch = safeOutboundFetch,
): Promise<() => Promise<void>> {
  const zoneId = await findZoneId(fetch, token, name);
  const record = await call<{ id: string }>(
    fetch,
    token,
    `/zones/${zoneId}/dns_records`,
    { method: "POST", body: { type: "TXT", name, content, ttl: 120 } },
  );
  return async () => {
    await call(fetch, token, `/zones/${zoneId}/dns_records/${record.id}`, {
      method: "DELETE",
    });
  };
}
