import type { AxiosAdapter } from "axios";
import { authApi, handleApiError } from "@/api/client";
import {
  sanitizeUiPreferences,
  type UiPreferences,
} from "@/types/ui-preferences";
import { createTtlRequestCache } from "@/lib/ttl-request-cache";

// Boot and the layout both read this within a moment of each other.
const recent = createTtlRequestCache<UiPreferences>(3000);

export function getUiPreferences(): Promise<UiPreferences> {
  return recent.get(async () => {
    try {
      const response = await authApi.get("/ui-preferences");
      return sanitizeUiPreferences(response.data?.preferences);
    } catch (error) {
      handleApiError(error, "fetch UI preferences");
    }
  });
}

/** Drops the shared copy, so the next user reads their own. */
export function forgetUiPreferences(): void {
  recent.invalidate();
}

/** Goes on after the page is gone, which an XMLHttpRequest does not. */
const sendKeepalive: AxiosAdapter = async (config) => {
  const { status, statusText } = await fetch(authApi.getUri(config), {
    method: "PUT",
    body: config.data as string,
    headers: config.headers.toJSON() as Record<string, string>,
    credentials: "include",
    keepalive: true,
  });
  return { data: null, status, statusText, headers: {}, config };
};

/**
 * Sends a partial document. The backend merges overrides two levels deep, so
 * only changed keys need to be sent; a null clears an override and hands the
 * knob back to the preset.
 */
export async function saveUiPreferences(
  preferences: Partial<UiPreferences> & Record<string, unknown>,
  /** For a save sent while the page unloads. */
  keepalive = false,
): Promise<void> {
  try {
    recent.invalidate();
    await authApi.put(
      "/ui-preferences",
      preferences,
      keepalive ? { adapter: sendKeepalive } : undefined,
    );
    recent.invalidate();
  } catch (error) {
    handleApiError(error, "save UI preferences");
  }
}
