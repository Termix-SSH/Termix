import type { ThemeId } from "@/types/ui-types";
import type { ThemeBase, ThemeFile } from "@/theme/theme-file";
import type { Density } from "@/theme/tokens";
import { createContext, useContext } from "react";

/** An unsaved look shown on the whole app, from the theme editor or gallery. */
export interface LookPreview {
  theme?: Pick<ThemeFile, "base" | "tokens">;
  density?: Density;
}

export type ThemeProviderState = {
  /** The theme id as chosen, System included. */
  theme: ThemeId;
  /** Dark or light, as drawn right now. */
  mode: ThemeBase;
  density: Density;
  /** The accent picked over the theme, or null for the theme's own. */
  accent: string | null;
  /** Pass persist false to show a theme without keeping it in this browser. */
  setTheme: (theme: ThemeId, persist?: boolean) => void;
  setThemePreview: (theme: ThemeId | null) => void;
  setLookPreview: (preview: LookPreview | null) => void;
};

const initialState: ThemeProviderState = {
  theme: "system",
  mode: "dark",
  density: "normal",
  accent: null,
  setTheme: () => null,
  setThemePreview: () => null,
  setLookPreview: () => null,
};

export const ThemeProviderContext =
  createContext<ThemeProviderState>(initialState);

export const useTheme = () => {
  const context = useContext(ThemeProviderContext);
  if (context === undefined)
    throw new Error("useTheme must be used within a ThemeProvider");
  return context;
};
