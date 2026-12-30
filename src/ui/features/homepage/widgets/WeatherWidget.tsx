import { usePluginApi, useTranslation } from "@/app-api";
import { useEffect, useState } from "react";
import { CloudIcon, FlameIcon, SunIcon } from "@/components/icons";
import { registerWidget } from "./WidgetRegistry";
import type { WeatherConfig, WidgetComponentProps } from "../types.js";
import { GRID_SIZE } from "../types.js";

import { WidgetTitle } from "@/components/widget-title";
import { runVisibleInterval } from "@/lib/visible-interval";
import { LoadingState } from "@/components/loading-state";

import { kit } from "@/components/kit-looks";
interface WttrCurrent {
  temp_C: string;
  FeelsLikeC: string;
  weatherDesc: { value: string }[];
  weatherCode: string;
}

interface WttrDay {
  mintempC: string;
  maxtempC: string;
  hourly: { weatherDesc: { value: string }[]; weatherCode: string }[];
}

interface WttrResponse {
  nearest_area: {
    areaName: { value: string }[];
    country: { value: string }[];
  }[];
  current_condition: WttrCurrent[];
  weather: WttrDay[];
}

function weatherIcon(code: string, size = 20) {
  const n = Number(code);
  if (n === 113) return <SunIcon size={size} className="text-warn" />;
  if (n <= 119) return <CloudIcon size={size} className="text-fg-dim" />;
  if (n <= 143) return <CloudIcon size={size} className="text-fg-dim" />;
  if (n <= 266) return <CloudIcon size={size} className="text-link" />;
  if (n <= 335) return <CloudIcon size={size} className="text-link" />;
  if (n <= 389) return <CloudIcon size={size} className="text-link" />;
  return <CloudIcon size={size} className="text-fg-dim" />;
}

function celsiusToF(c: number) {
  return Math.round((c * 9) / 5 + 32);
}

export function WeatherWidget({
  widget,
  config,
}: WidgetComponentProps<WeatherConfig>) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const { location, unit, showForecast } = config;
  const [data, setData] = useState<WttrResponse | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!location) return;
    let cancelled = false;
    const fetchWeather = async () => {
      try {
        setError(false);
        // Plugin views can't reach other sites, so the server fetches it.
        const res = await api.get<WttrResponse>("/proxy", {
          params: {
            url: `https://wttr.in/${encodeURIComponent(location)}?format=j1`,
            ttl: 600,
          },
        });
        // A busy weather service can answer with something else.
        if (!res.data?.current_condition?.[0]) throw new Error("No weather");
        if (!cancelled) setData(res.data);
      } catch {
        if (!cancelled) setError(true);
      }
    };
    fetchWeather();
    const stop = runVisibleInterval(
      () => {
        void fetchWeather();
      },
      10 * 60 * 1000,
    );
    return () => {
      cancelled = true;
      stop();
    };
  }, [api, location]);

  if (!location) {
    return (
      <div className="flex items-center justify-center w-full h-full text-small text-fg-dim p-3 text-center">
        {t("homepage.configureLocation")}
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center w-full h-full text-small text-error p-3 text-center">
        {t("homepage.weatherLoadFailed", { location })}
      </div>
    );
  }

  if (!data) {
    return <LoadingState compact label={t("common.loading")} />;
  }

  const current = data.current_condition[0];
  const area = data.nearest_area[0];
  const cityName = area?.areaName[0]?.value ?? location;
  const tempC = Number(current.temp_C);
  const feelsC = Number(current.FeelsLikeC);
  const displayTemp = unit === "F" ? `${celsiusToF(tempC)}°F` : `${tempC}°C`;
  const displayFeels = unit === "F" ? `${celsiusToF(feelsC)}°F` : `${feelsC}°C`;
  const desc = current.weatherDesc[0]?.value ?? "";
  const code = current.weatherCode;

  return (
    <div className="flex flex-col w-full h-full overflow-hidden">
      <WidgetTitle title={widget.title} icon={<SunIcon size={12} />} />
      <div className="flex flex-col flex-1 p-3 gap-2 overflow-auto">
        {/* Current conditions */}
        <div className="flex items-center gap-3 flex-1 min-h-0">
          <div className="shrink-0">{weatherIcon(code, 32)}</div>
          <div className="flex flex-col min-w-0">
            <span className="text-title font-strong text-fg">
              {displayTemp}
            </span>
            <span className="text-small text-fg-dim truncate">{desc}</span>
            <span className="text-small text-fg-dim">
              {t("homepage.feelsLike", { temperature: displayFeels })}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <FlameIcon size={12} className="text-fg-dim shrink-0" />
          <span className="text-small font-strong text-fg truncate">
            {cityName}
          </span>
        </div>

        {/* 3-day forecast */}
        {showForecast && data.weather.length >= 3 && (
          <div className={`flex gap-1 pt-2 mt-auto shrink-0 ${kit.lineTop}`}>
            {data.weather.slice(0, 3).map((day, i) => {
              const hourly = day.hourly[4] ?? day.hourly[0];
              const minC = Number(day.mintempC);
              const maxC = Number(day.maxtempC);
              const lo = unit === "F" ? `${celsiusToF(minC)}°` : `${minC}°`;
              const hi = unit === "F" ? `${celsiusToF(maxC)}°` : `${maxC}°`;
              const dayLabel =
                i === 0
                  ? t("homepage.forecastToday")
                  : i === 1
                    ? t("homepage.forecastTomorrow")
                    : "+2";
              return (
                <div
                  key={i}
                  className="flex-1 flex flex-col items-center gap-1"
                >
                  <span className="text-small text-fg-dim">{dayLabel}</span>
                  {weatherIcon(hourly?.weatherCode ?? "113", 12)}
                  <span className="text-small text-fg">{hi}</span>
                  <span className="text-small text-fg-dim">{lo}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

registerWidget<WeatherConfig>({
  id: "weather",
  name: "Weather",
  description: "Live weather for any location",
  category: "info",
  icon: <SunIcon size={16} />,
  defaultConfig: { location: "", unit: "C", showForecast: true },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 7 },
  minSize: { w: GRID_SIZE * 2, h: GRID_SIZE * 2 },
  component: WeatherWidget,
});
