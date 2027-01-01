import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { ThemeId } from "@/types/ui-types";
import { useLookState } from "@/look/theme-choice";
import {
  effectiveThemeId,
  resolveTheme,
  themeColor,
} from "@/look/theme-registry";
import {
  applyLook,
  cacheLook,
  readCachedLook,
  type AppliedLook,
} from "@/theme/apply";
import { accentTokens, useAccent } from "@/theme/accent";
import { uiFontTokens, useUiFont } from "@/theme/ui-font";
import type { ThemeBase } from "@/theme/theme-file";
import {
  ThemeProviderContext,
  type ThemeProviderState,
  type LookPreview,
} from "@/look/use-theme";

type ThemeProviderProps = {
  children: React.ReactNode;
  defaultTheme?: ThemeId;
  storageKey?: string;
};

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
  const [picked, setPicked] = useState(false);
  const [themePreview, setThemePreview] = useState<ThemeId | null>(null);
  const [lookPreview, setLookPreview] = useState<LookPreview | null>(null);
  const look = useLookState();
  const systemMode = useSystemMode();
  const accent = useAccent();
  const uiFont = useUiFont();
  const [start] = useState({ accent, uiFont });
  const [changed, setChanged] = useState(false);
  if (!changed && (accent !== start.accent || uiFont !== start.uiFont))
    setChanged(true);

  const shownTheme = effectiveThemeId(theme, look.response);
  // Until the server says which theme it is, the last look stays on screen.
  const undecided =
    !look.response &&
    !themePreview &&
    !lookPreview &&
    !changed &&
    (!picked || shownTheme !== theme);
  const applied = useMemo<AppliedLook>(() => {
    const last = undecided ? readCachedLook() : null;
    if (last) return last;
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
        ...accentTokens(accent, themeColor(def, "content")),
        ...uiFontTokens(uiFont),
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the System theme follows the OS when it switches
  }, [
    undecided,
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
      setPicked(true);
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
