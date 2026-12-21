import { authApi } from "@/main-axios";
import type { ThemeFile } from "@/theme/theme-file";
import type { Density } from "@/theme/tokens";

/** A theme an admin added for everyone. */
export interface ServerTheme {
  /** Always starts with "server-". */
  id: string;
  theme: ThemeFile;
}

/** Everything the browser picks the theme from. */
export interface LookResponse {
  themeId: string | null;
  /** Admin default. */
  defaults: { theme: string | null };
  /** Themes an admin added for everyone. */
  themes?: ServerTheme[];
  /** The user's own theme, made in the theme editor or imported. */
  own?: ThemeFile | null;
  density?: Density;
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

/** The user's own theme file and density. Null clears the own theme. */
export async function saveOwnLook(patch: {
  theme?: ThemeFile | null;
  density?: Density;
}): Promise<{ own: ThemeFile | null; density: Density }> {
  const response = await authApi.put("/user-preferences/look/own", patch);
  return response.data;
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

/** Admin only. Adds or replaces a theme everyone can pick. */
export async function saveServerTheme(
  id: string,
  theme: ThemeFile,
): Promise<{ themes: ServerTheme[] }> {
  const response = await authApi.put(
    `/user-preferences/look/themes/${encodeURIComponent(id)}`,
    theme,
  );
  return response.data;
}

/** Admin only. */
export async function deleteServerTheme(
  id: string,
): Promise<{ themes: ServerTheme[] }> {
  const response = await authApi.delete(
    `/user-preferences/look/themes/${encodeURIComponent(id)}`,
  );
  return response.data;
}
