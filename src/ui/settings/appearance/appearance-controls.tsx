import { useTranslation } from "react-i18next";
import type { ThemeId } from "@/types/ui-types";
import {
  SYSTEM_THEME,
  groupThemes,
  themeLabel,
  useThemes,
} from "@/look/theme-registry";

interface ThemeOption {
  id: ThemeId;
  label: string;
}

/** Every theme to pick from under its heading. System is first, without one. */
export function useThemeGroups(): { label?: string; options: ThemeOption[] }[] {
  const { t } = useTranslation();
  const themes = useThemes();
  return [
    {
      options: [
        {
          id: SYSTEM_THEME,
          label: t("newUi.sidebar.userProfile.themeSystem"),
        },
      ],
    },
    ...groupThemes(themes, t).map((group) => ({
      label: group.label,
      options: group.themes.map((theme) => ({
        id: theme.id,
        label: themeLabel(theme, t),
      })),
    })),
  ];
}

export function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value) || /^#[0-9a-fA-F]{3}$/.test(value);
}
