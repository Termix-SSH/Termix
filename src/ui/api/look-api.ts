import { authApi } from "@/main-axios";

/** Everything the browser picks the theme from. */
export interface LookResponse {
  themeId: string | null;
  /** Admin default. */
  defaults: { theme: string | null };
  /** TERMIX_SAFE_MODE is set: plugins do not run. */
  safeMode?: boolean;
}

export async function getLook(): Promise<LookResponse> {
  const response = await authApi.get("/user-preferences/look");
  return response.data;
}

/** The user's own theme; null follows the default. */
export async function saveUserTheme(themeId: string | null): Promise<void> {
  await authApi.put("/user-preferences", { themeId });
}

/** Admin only. Null clears the default. */
export async function saveDefaultTheme(
  theme: string | null,
): Promise<{ theme: string | null }> {
  const response = await authApi.put("/user-preferences/look/defaults", {
    theme,
  });
  return response.data;
}
