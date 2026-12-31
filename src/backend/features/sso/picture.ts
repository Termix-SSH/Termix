/**
 * Reads the picture a provider names for someone. The server asks for it, with
 * the same address guard as the rest of the sign in, never the browser.
 */

import { MAX_PICTURE_BYTES } from "../../auth/profile-picture.js";
import type { PictureLoader } from "../../auth/types.js";
import {
  readBodyLimited,
  ResponseTooLargeError,
} from "../../utils/read-limited.js";
import { fetchWithOptions, providerFetchOptions } from "./oidc-protocol.js";
import type { OidcConfig } from "./types.js";

const TIMEOUT_MS = 10_000;

function parseAddress(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** Whether the picture sits on one of the provider's own addresses. */
function onProvider(picture: URL, config: OidcConfig): boolean {
  return [
    config.issuer_url,
    config.userinfo_url,
    config.token_url,
    config.authorization_url,
  ].some((address) => parseAddress(address)?.origin === picture.origin);
}

/** Null when the claim names no picture that can be fetched. */
export function pictureLoader(
  claim: unknown,
  config: OidcConfig,
  accessToken: unknown,
): PictureLoader | null {
  const picture = parseAddress(claim);
  if (!picture) return null;
  return async () => {
    const options = {
      ...providerFetchOptions(config),
      // Covers the whole download, not only the wait for an answer.
      signal: AbortSignal.timeout(TIMEOUT_MS),
    };
    let response = await fetchWithOptions(picture.href, options);
    // The token only goes to the provider itself, and only when it asks.
    if (
      (response.status === 401 || response.status === 403) &&
      typeof accessToken === "string" &&
      onProvider(picture, config)
    ) {
      await response.body?.cancel().catch(() => {});
      response = await fetchWithOptions(picture.href, {
        ...options,
        headers: { Authorization: `Bearer ${accessToken}` },
      });
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`The picture address answered ${response.status}`);
    }
    try {
      return await readBodyLimited(response, MAX_PICTURE_BYTES);
    } catch (error) {
      if (error instanceof ResponseTooLargeError) return null;
      throw error;
    }
  };
}
