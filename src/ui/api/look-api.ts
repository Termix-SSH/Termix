import { authApi } from "@/main-axios";
import type { CommunityChoice, ThemeFile } from "@/theme/theme-file";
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
  /** The community theme the user applied. */
  community?: CommunityChoice | null;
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

/** A theme listed in Termix-Registry. */
export interface GalleryTheme {
  id: string;
  name: string;
  author: string;
  base: ThemeFile["base"];
  preview: {
    background: string;
    panel: string;
    text: string;
    accent: string;
  };
}

export async function listCommunityThemes(): Promise<GalleryTheme[]> {
  const response = await authApi.get("/user-preferences/look/community");
  return response.data.themes;
}

export async function getCommunityTheme(id: string): Promise<ThemeFile> {
  const response = await authApi.get(
    `/user-preferences/look/community/${encodeURIComponent(id)}`,
  );
  return response.data.theme;
}

/** The server fetches the address; nothing is saved. */
export async function fetchThemeFromUrl(url: string): Promise<ThemeFile> {
  const response = await authApi.post("/user-preferences/look/import", {
    url,
  });
  return response.data.theme;
}

/** The user's own theme file, community theme and density. Null clears. */
export async function saveOwnLook(patch: {
  theme?: ThemeFile | null;
  community?: CommunityChoice | null;
  density?: Density;
}): Promise<{
  own: ThemeFile | null;
  community?: CommunityChoice | null;
  density: Density;
}> {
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
