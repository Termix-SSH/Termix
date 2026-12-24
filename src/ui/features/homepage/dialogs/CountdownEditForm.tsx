import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Checkbox } from "@/components/checkbox";
import type { CountdownConfig, WidgetEditFormProps } from "../types.js";

export function CountdownEditForm({
  config,
  onChange,
}: WidgetEditFormProps<CountdownConfig>) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.countdownLabel")}
        </label>
        <Input
          aria-label={t("homepage.countdownLabel")}
          value={config.label}
          onChange={(e) => onChange({ ...config, label: e.target.value })}
          placeholder={t("homepage.countdownLabelPlaceholder")}
          className="h-control text-small"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.targetDate")}
        </label>
        <Input
          aria-label={t("homepage.targetDate")}
          type="datetime-local"
          value={config.targetDate}
          onChange={(e) => onChange({ ...config, targetDate: e.target.value })}
          className="h-control text-small"
        />
      </div>
      <label className="flex items-center gap-2 text-small text-fg-dim cursor-pointer">
        <Checkbox
          checked={config.showDays}
          onCheckedChange={(checked) =>
            onChange({ ...config, showDays: checked === true })
          }
        />
        {t("homepage.countdownShowDays")}
      </label>
      <label className="flex items-center gap-2 text-small text-fg-dim cursor-pointer">
        <Checkbox
          checked={config.showHours}
          onCheckedChange={(checked) =>
            onChange({ ...config, showHours: checked === true })
          }
        />
        {t("homepage.countdownShowHours")}
      </label>
    </div>
  );
}
