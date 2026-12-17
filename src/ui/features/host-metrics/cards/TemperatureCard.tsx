import { useCardSettings } from "../card-settings";
import { StatRow } from "@/components/charts";
import { MetricCard } from "@/components/metric-card";
import { Select2 } from "@/components/select2";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import { FlameIcon } from "@/components/icons";
import { useSettings, useTranslation } from "@/app-api";
import { useEffect, useState } from "react";
import {
  formatTemperature,
  selectTemperatureSensor,
  temperaturePreferenceKey,
  temperatureUnitOf,
} from "../temperature-preference";

import { kit } from "@/components/kit-looks";
export function TemperatureCard({
  metrics,
  hostId,
}: {
  metrics: ServerMetrics | null;
  hostId: number | null;
}) {
  const { t } = useTranslation();
  const settings = useCardSettings();
  const unit = temperatureUnitOf(useSettings("user").values.temperatureUnit);
  const temperature = metrics?.temperature;
  const sensors = temperature?.sensors ?? [];
  const [preferredLabel, setPreferredLabel] = useState("");

  useEffect(() => {
    setPreferredLabel(
      hostId === null
        ? ""
        : (localStorage.getItem(temperaturePreferenceKey(hostId)) ?? ""),
    );
  }, [hostId]);

  const preferredSensor = selectTemperatureSensor(sensors, preferredLabel);
  const displayedTemperature =
    preferredSensor?.celsius ?? temperature?.highestCelsius;
  const displayedLabel =
    preferredSensor?.label ?? t("hostMetrics.highestTemperature");

  const chooseSensor = (label: string) => {
    setPreferredLabel(label);
    if (hostId === null) return;
    const key = temperaturePreferenceKey(hostId);
    if (label) localStorage.setItem(key, label);
    else localStorage.removeItem(key);
  };

  return (
    <MetricCard
      title={t("hostMetrics.temperature")}
      icon={<FlameIcon className="size-icon" />}
      scroll={sensors.length > 4}
      scrollMax={220}
    >
      <div className="flex flex-col gap-3">
        <div>
          <div className="text-title font-strong tabular-nums">
            {formatTemperature(displayedTemperature, unit)}
          </div>
          <div className="mt-1 text-small text-fg-dim">{displayedLabel}</div>
        </div>

        {sensors.length > 1 && (
          <label className="flex flex-col gap-1 text-small text-fg-dim">
            <span>{t("hostMetrics.primaryTemperatureSensor")}</span>
            <Select2
              value={preferredSensor?.label ?? ""}
              onChange={(event) => chooseSensor(event.target.value)}
              className={`h-control px-2 text-small text-fg outline-none ${kit.content} ${kit.lineBox} ${kit.focusRing}`}
            >
              <option value="">{t("hostMetrics.highestTemperature")}</option>
              {sensors.map((sensor) => (
                <option key={sensor.label} value={sensor.label}>
                  {sensor.label}
                </option>
              ))}
            </Select2>
          </label>
        )}

        {settings.showSensors !== false &&
          (sensors.length === 0 ? null : (
            <div className={`flex flex-col ${kit.linesBetween}`}>
              {sensors.map((sensor) => (
                <StatRow
                  key={`${sensor.label}-${sensor.celsius}`}
                  label={sensor.label}
                  value={formatTemperature(sensor.celsius, unit)}
                  mono
                />
              ))}
            </div>
          ))}
      </div>
    </MetricCard>
  );
}
