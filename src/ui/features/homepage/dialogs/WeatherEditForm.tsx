import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Switch } from "@/components/switch";

import type { WeatherConfig, WidgetEditFormProps } from "../types.js";

import { kit } from "@/components/kit-looks";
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
        <div className={`flex gap-0 ${kit.lineBox}`}>
          {(["C", "F"] as const).map((u) => (
            <button
              key={u}
              type="button"
              onClick={() => onChange({ ...config, unit: u })}
              className={`flex-1 h-control text-small ${
                config.unit === u
                  ? `text-accent ${kit.selected}`
                  : `text-fg-dim hover:text-fg ${kit.hover}`
              }`}
            >
              °{u}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between">
        <label className="text-small font-strong text-fg">
          {t("homepage.showForecast")}
        </label>
        <Switch
          checked={config.showForecast}
          onCheckedChange={(v) => onChange({ ...config, showForecast: v })}
        />
      </div>
    </div>
  );
}
