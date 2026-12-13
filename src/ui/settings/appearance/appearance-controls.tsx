import { useTranslation } from "react-i18next";
import type { ThemeId } from "@/types/ui-types";
import {
  SYSTEM_THEME,
  themeLabel,
  useThemes,
  type ThemeSwatch,
} from "@/look/theme-registry";
interface ThemeOption {
  id: ThemeId;
  label: string;
  /** Null for System, which previews light and dark side by side. */
  swatch: ThemeSwatch | null;
}

/** Every theme to pick from, System first, plugin themes included. */
export function useThemeOptions(): ThemeOption[] {
  const { t } = useTranslation();
  const themes = useThemes();
  return [
    {
      id: SYSTEM_THEME,
      label: t("newUi.sidebar.userProfile.themeSystem"),
      swatch: null,
    },
    ...themes.map((theme) => ({
      id: theme.id,
      label: themeLabel(theme, t),
      swatch: theme.swatch,
    })),
  ];
}

export function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value) || /^#[0-9a-fA-F]{3}$/.test(value);
}
