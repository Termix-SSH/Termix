/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import type { ThemeId } from "@/types/ui-types";
import { useLookState } from "@/look/theme-choice";
import { effectiveThemeId, resolveTheme } from "@/look/theme-registry";
import {
  applyLook,
  cacheLook,
  readCachedLook,
  type AppliedLook,
} from "@/theme/apply";
import { accentTokens, useAccent } from "@/theme/accent";
import { uiFontTokens, useUiFont } from "@/theme/ui-font";
import type { ThemeBase, ThemeFile } from "@/theme/theme-file";
import type { Density } from "@/theme/tokens";

type ThemeProviderProps = {
  children: React.ReactNode;
  defaultTheme?: ThemeId;
  storageKey?: string;
};

/** An unsaved look shown on the whole app, from the theme editor or gallery. */
export interface LookPreview {
  theme?: Pick<ThemeFile, "base" | "tokens">;
  density?: Density;
}

type ThemeProviderState = {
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

const ThemeProviderContext = createContext<ThemeProviderState>(initialState);

function useSystemMode(): ThemeBase {
  const query = () =>
    window.matchMedia?.("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  const [mode, setMode] = useState<ThemeBase>(query);
  useEffect(() => {
    const list = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!list) return;
    const update = () => setMode(query());
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, []);
  return mode;
}

export function ThemeProvider({
  children,
  defaultTheme = "system",
  storageKey = "vite-ui-theme",
  ...props
}: ThemeProviderProps) {
  const [theme, setTheme] = useState<ThemeId>(() => {
    // The last look this browser drew, before the server has answered.
    const cached = readCachedLook();
    if (cached) applyLook(cached);
    return (localStorage.getItem(storageKey) as ThemeId) || defaultTheme;
  });
  const [themePreview, setThemePreview] = useState<ThemeId | null>(null);
  const [lookPreview, setLookPreview] = useState<LookPreview | null>(null);
  const look = useLookState();
  const systemMode = useSystemMode();
  const accent = useAccent();
  const uiFont = useUiFont();

  const shownTheme = effectiveThemeId(theme, look.response);
  const applied = useMemo<AppliedLook>(() => {
    const def = resolveTheme(themePreview ?? shownTheme, look.response);
    const density = lookPreview?.density ?? look.response?.density ?? "normal";
    if (lookPreview?.theme) {
      return {
        base: lookPreview.theme.base,
        density,
        tokens: lookPreview.theme.tokens,
      };
    }
    // A theme being edited shows its own accent and font; otherwise a picked one wins.
    return {
      base: def.mode,
      density,
      tokens: {
        ...def.tokens,
        ...accentTokens(accent),
        ...uiFontTokens(uiFont),
      },
    };
    // systemMode: System follows the OS when it switches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    themePreview,
    shownTheme,
    look.response,
    lookPreview,
    systemMode,
    accent,
    uiFont,
  ]);

  useLayoutEffect(() => {
    applyLook(applied);
    if (!themePreview && !lookPreview) cacheLook(applied);
  }, [applied, themePreview, lookPreview]);

  const value: ThemeProviderState = {
    theme: shownTheme,
    mode: applied.base,
    density: applied.density,
    accent,
    setTheme: (next: ThemeId, persist = true) => {
      if (persist) localStorage.setItem(storageKey, next);
      setTheme(next);
    },
    setThemePreview,
    setLookPreview,
  };

  return (
    <ThemeProviderContext.Provider {...props} value={value}>
      {children}
    </ThemeProviderContext.Provider>
  );
}

export const useTheme = () => {
  const context = useContext(ThemeProviderContext);
  if (context === undefined)
    throw new Error("useTheme must be used within a ThemeProvider");
  return context;
};
