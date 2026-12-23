import { PaintbrushIcon } from "@/components/icons";
import { FakeSwitch, SectionCard, SettingRow } from "@/components/section-card";
import { useTranslation } from "@/app-api";
import { HighlightRules } from "./HighlightRules";
import type {
  HostHighlights,
  TerminalThemeColors,
} from "../../../../types/ssh-terminal/terminal-settings";

/** The highlights one host adds to the user's, or uses instead of them. */
export function HostHighlightsCard({
  value,
  onChange,
  colors,
}: {
  value: HostHighlights;
  onChange: (value: HostHighlights) => void;
  colors: Partial<TerminalThemeColors>;
}) {
  const { t } = useTranslation();
  return (
    <SectionCard
      title={t("hosts.highlights")}
      icon={<PaintbrushIcon className="size-icon" />}
    >
      <div className="flex flex-col gap-2 py-3">
        <p className="text-small text-fg-dim">
          {t("hosts.highlightsHostDesc")}
        </p>
        <HighlightRules
          rules={value.rules}
          onChange={(rules) => onChange({ ...value, rules })}
          colors={colors}
        />
        <SettingRow
          label={t("hosts.highlightsOnlyHost")}
          defaultKey="hostHighlights"
          description={t("hosts.highlightsOnlyHostDesc")}
        >
          <FakeSwitch
            checked={value.replace}
            onChange={(replace) => onChange({ ...value, replace })}
          />
        </SettingRow>
      </div>
    </SectionCard>
  );
}
