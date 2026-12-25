import { drawnThemeId } from "@/look/theme-registry";
import { toast } from "sonner";
import { PaintbrushIcon } from "@/components/icons";
import { SectionCard } from "@/components/section-card";
import { useSettings, useTranslation } from "@/app-api";
import { useTheme } from "@/components/use-theme";
import { HighlightRules } from "./HighlightRules";
import { resolveTermixThemeColors } from "../look/terminal-theme";
import {
  readUserSettings,
  type HighlightRule,
  type HostTerminalSettings,
} from "../../../../types/ssh-terminal/terminal-settings";
import { invalidateTerminalClientSettings } from "../terminal-settings";

/** The user's own highlights, saved as they change. */
export function UserHighlights({ look }: { look: HostTerminalSettings }) {
  const { t } = useTranslation();
  const settings = useSettings("user");
  const appTheme = drawnThemeId(useTheme());
  const rules = readUserSettings(settings.values).highlights;

  const save = (highlights: HighlightRule[]) => {
    void settings
      .save({ highlights })
      .then(invalidateTerminalClientSettings)
      .catch(() => toast.error(t("terminalLook.highlightSaveFailed")));
  };

  return (
    <SectionCard
      title={t("terminalLook.highlights")}
      icon={<PaintbrushIcon className="size-icon" />}
    >
      <div className="flex flex-col gap-2 py-3">
        <p className="text-small text-fg-dim">
          {t("terminalLook.highlightsDesc")}
        </p>
        <HighlightRules
          rules={rules}
          onChange={save}
          colors={resolveTermixThemeColors(
            look.theme,
            appTheme,
            look.customThemeColors,
          )}
        />
      </div>
    </SectionCard>
  );
}
