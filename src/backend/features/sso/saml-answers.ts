import crypto from "node:crypto";
import type { FeatureContext } from "../types.js";
import type { Answer } from "./identity.js";
import { createPendingStore } from "./pending-store.js";
import { isNonEmptyString } from "../../utils/values.js";

const PREFIX = "saml-resp:";
const TTL_MS = 2 * 60 * 1000;
// The key value store takes 256 KB per entry.
const MAX_RESPONSE = 240 * 1024;

interface KeptResponse {
  response: string;
  token: string;
  createdAt: number;
}

/** Posted SAML answers, waiting for the browser's redirect to the callback. */
export function createSamlAnswers(ctx: FeatureContext) {
  const kept = createPendingStore(ctx, PREFIX, TTL_MS);

  /** Gives the token the redirect has to bring back. */
  async function keep(
    state: string,
    response: unknown,
  ): Promise<string | null> {
    if (!isNonEmptyString(response) || response.length > MAX_RESPONSE)
      return null;
    const token = crypto.randomBytes(24).toString("base64url");
    // One per login: a second answer takes the place of the first.
    await kept.add(state, { response, token, createdAt: Date.now() });
    return token;
  }

  /** The request's answer, taking a kept SAML response out. */
  async function read(
    source: Record<string, unknown>,
    state: string,
  ): Promise<Answer> {
    const { code, saml } = source;
    if (!isNonEmptyString(saml)) return isNonEmptyString(code) ? { code } : {};
    const key = `${PREFIX}${state}`;
    const entry = (await ctx.kv.get(key)) as KeptResponse | null;
    if (!entry || entry.token !== saml) return {};
    await ctx.kv.delete(key);
    return Date.now() - entry.createdAt > TTL_MS
      ? {}
      : { samlResponse: entry.response };
  }

  return { keep, read };
}
