import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Switch } from "@/components/switch";

import type { ClockConfig, WidgetEditFormProps } from "../types.js";
import { validateClockTimezone } from "../clock-timezone";

import { kit } from "@/components/kit-looks";
export function ClockEditForm({
  config,
  onChange,
}: WidgetEditFormProps<ClockConfig>) {
  const { t } = useTranslation();

  const invalidTimezone = !validateClockTimezone(config.timezone).valid;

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
          placeholder={t("homepage.timezonePlaceholder")}
          aria-invalid={invalidTimezone}
          className={
            invalidTimezone
              ? `h-control text-normal ${kit.errorColor}`
              : "h-control text-normal"
          }
        />
        {invalidTimezone && (
          <p className="text-small text-error">
            {t("homepage.invalidTimezone")}
          </p>
        )}
      </div>
      <div className="flex items-center justify-between">
        <label className="text-small font-strong text-fg">
          {t("homepage.showSeconds")}
        </label>
        <Switch
          aria-label={t("homepage.showSeconds")}
          checked={config.showSeconds}
          onCheckedChange={(v) => onChange({ ...config, showSeconds: v })}
        />
      </div>
      <div className="flex items-center justify-between">
        <label className="text-small font-strong text-fg">
          {t("homepage.format12h")}
        </label>
        <Switch
          aria-label={t("homepage.format12h")}
          checked={config.format === "12h"}
          onCheckedChange={(v) =>
            onChange({ ...config, format: v ? "12h" : "24h" })
          }
        />
      </div>
    </div>
  );
}
