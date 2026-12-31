import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Checkbox } from "@/components/checkbox";
import type { CalendarConfig, WidgetEditFormProps } from "../types.js";

export function CalendarEditForm({
  config,
  onChange,
}: WidgetEditFormProps<CalendarConfig>) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.timezone")}
        </label>
        <Input
          aria-label={t("homepage.timezone")}
          value={config.timezone ?? ""}
          onChange={(e) =>
            onChange({ ...config, timezone: e.target.value || undefined })
          }
          placeholder="UTC"
          className="h-control text-small"
        />
      </div>
      <label className="flex items-center gap-2 text-small text-fg-dim cursor-pointer">
        <Checkbox
          checked={config.startOnMonday}
          onCheckedChange={(checked) =>
            onChange({ ...config, startOnMonday: checked === true })
          }
        />
        {t("homepage.startOnMonday")}
      </label>
    </div>
  );
}
