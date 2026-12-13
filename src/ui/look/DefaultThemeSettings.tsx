import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Select2 } from "@/components/select2";
import { chooseDefaultTheme, useLookState } from "@/look/theme-choice";
import { OWN_THEME, themeLabel, useThemes } from "@/look/theme-registry";

const selectClass =
  "w-full px-2.5 py-1.5 text-xs bg-background border border-border text-foreground outline-none focus:ring-1 focus:ring-ring appearance-none pr-7";

/** The theme everyone sees until they pick their own. Admins only. */
export function DefaultThemeSettings({ isAdmin }: { isAdmin: boolean }) {
  const { t } = useTranslation();
  const look = useLookState();
  // The admin's own theme is theirs alone, never a default.
  const themes = useThemes().filter((theme) => theme.id !== OWN_THEME);
  const response = look.response;
  if (!isAdmin || !response) return null;

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11px] font-medium text-foreground">
        {t("looks.defaultsLabel")}
      </span>
      <p className="text-[11px] text-muted-foreground">
        {t("looks.defaultThemeHint")}
      </p>
      <Select2
        value={response.defaults.theme ?? ""}
        onChange={(e) =>
          void chooseDefaultTheme(e.target.value || null)
            .then(() => toast.success(t("looks.defaultSaved")))
            .catch(() => toast.error(t("looks.saveFailed")))
        }
        className={selectClass}
      >
        <option value="">{t("looks.followDefault")}</option>
        {themes.map((theme) => (
          <option key={theme.id} value={theme.id}>
            {themeLabel(theme, t)}
          </option>
        ))}
      </Select2>
    </div>
  );
}
