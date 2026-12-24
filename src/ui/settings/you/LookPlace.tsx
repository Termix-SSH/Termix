import "@/i18n/parts/look-settings";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { Switch } from "@/components/switch";
import { ToolbarSelect } from "@/components/panel-layout";
import { applyFontSize, normalizeFontSize, FONT_SIZES } from "@/lib/theme";
import { changeAppLanguage, normalizeLanguageCode } from "@/i18n/i18n";
import { LANGUAGES } from "@/i18n/languages";
import type { FontSizeId } from "@/types/ui-types";
import { useHostSidebarPreferences } from "@/sidebar/tree/hooks/useHostSidebarPreferences";
import { ThemeSettings, ServerThemeSettings } from "./ThemeSettings";
import { Branding } from "./Branding";
import { CommunityThemes } from "./CommunityThemes";
import { Advanced, Block, PlaceBody, SettingRow } from "../parts";
import { savePrefs, useSettings } from "../context";
import { DateRows } from "./DateRows";

const FONT_SIZE_KEYS: Record<FontSizeId, string> = {
  xs: "settings.look.fontXs",
  sm: "settings.look.fontSm",
  md: "settings.look.fontMd",
  lg: "settings.look.fontLg",
  xl: "settings.look.fontXl",
};

/** Settings > Look. */
export default function LookPlace() {
  const { t } = useTranslation();
  const { isAdmin, userPrefs } = useSettings();
  const cloud = userPrefs?.storageMode === "cloud";
  const [fontSize, setFontSize] = React.useState<FontSizeId>(() =>
    normalizeFontSize(localStorage.getItem("termix-font-size")),
  );
  const [language, setLanguage] = React.useState(() =>
    normalizeLanguageCode(localStorage.getItem("i18nextLng")),
  );
  const { preferences, update } = useHostSidebarPreferences();

  return (
    <PlaceBody>
      <Block title={t("settings.look.colors")}>
        <ThemeSettings />
        <SettingRow
          id="look.statusColors"
          label={t("settings.look.statusColors")}
          hint={t("settings.look.statusColorsHint")}
        >
          <Switch
            checked={preferences.display.statusColorScheme === "status"}
            onCheckedChange={(on) =>
              update((prev) => ({
                ...prev,
                display: {
                  ...prev.display,
                  statusColorScheme: on ? "status" : "accent",
                },
              }))
            }
          />
        </SettingRow>
      </Block>
      <CommunityThemes />
      <Block title={t("settings.look.text")}>
        <SettingRow id="look.fontSize" label={t("settings.look.fontSize")}>
          <ToolbarSelect
            value={fontSize}
            label={t("settings.look.fontSize")}
            options={FONT_SIZES.map((size) => ({
              value: size.id,
              label: t(FONT_SIZE_KEYS[size.id]),
            }))}
            onChange={(next) => {
              setFontSize(next);
              applyFontSize(next);
              if (cloud) savePrefs({ fontSize: next });
            }}
          />
        </SettingRow>
        <SettingRow id="look.language" label={t("settings.look.language")}>
          <ToolbarSelect
            value={language}
            label={t("settings.look.language")}
            options={LANGUAGES.map((entry) => ({
              value: entry.code,
              label: entry.label,
            }))}
            onChange={(code) =>
              void changeAppLanguage(code).then((next) => {
                setLanguage(next);
                if (cloud) savePrefs({ language: next });
              })
            }
          />
        </SettingRow>
        <Advanced>
          <DateRows cloud={cloud} />
        </Advanced>
      </Block>
      {isAdmin && (
        <Block title={t("settings.look.forEveryone")}>
          <ServerThemeSettings />
          <Advanced>
            <Branding />
          </Advanced>
        </Block>
      )}
    </PlaceBody>
  );
}
