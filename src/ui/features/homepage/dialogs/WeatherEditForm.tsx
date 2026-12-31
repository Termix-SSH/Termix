import { ButtonGroup } from "@/components/button";
import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Switch } from "@/components/switch";

import type { WeatherConfig, WidgetEditFormProps } from "../types.js";

export function WeatherEditForm({
  config,
  onChange,
}: WidgetEditFormProps<WeatherConfig>) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.location")}
        </label>
        <Input
          aria-label={t("homepage.location")}
          value={config.location}
          onChange={(e) => onChange({ ...config, location: e.target.value })}
          placeholder={t("homepage.locationPlaceholder")}
          className="h-control text-normal"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.temperatureUnit")}
        </label>
        <ButtonGroup<"C" | "F">
          label={t("homepage.temperatureUnit")}
          value={config.unit}
          onChange={(next) => onChange({ ...config, unit: next })}
          items={[
            { value: "C", label: "°C" },
            { value: "F", label: "°F" },
          ]}
        />
      </div>
      <div className="flex items-center justify-between">
        <label className="text-small font-strong text-fg">
          {t("homepage.showForecast")}
        </label>
        <Switch
          aria-label={t("homepage.showForecast")}
          checked={config.showForecast}
          onCheckedChange={(v) => onChange({ ...config, showForecast: v })}
        />
      </div>
    </div>
  );
}
