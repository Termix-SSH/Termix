import { useEffect, useState, type ComponentType } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Card } from "@/components/card";
import { IconButton } from "@/components/button";
import { LoadingState } from "@/components/loading-state";
import { DownloadIcon, PulseIcon } from "@/components/icons";
import { runVisibleInterval } from "@/lib/visible-interval";
import { saveFile } from "@/lib/save-file";
import {
  dayBars,
  formatPercent,
  type DayBar,
  type HostHistory,
  type Outage,
} from "../../../types/host-status/history.js";
import type { HistoryApi } from "./api";

const RANGES = ["7", "30", "90"] as const;
const MAX_BARS = 90;
/** A short outage still has to be seen in a day's bar. */
const MIN_DOWN_SHARE = 0.25;

/** "3 d 4 h", "2 h 5 min", "4 min". */
export function formatDuration(ms: number, locale?: string): string {
  const unit = (value: number, name: "day" | "hour" | "minute") =>
    new Intl.NumberFormat(locale, {
      style: "unit",
      unit: name,
      unitDisplay: "short",
    }).format(value);
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days) return `${unit(days, "day")} ${unit(hours, "hour")}`;
  if (hours) return `${unit(hours, "hour")} ${unit(minutes % 60, "minute")}`;
  return unit(minutes, "minute");
}

/**
 * One bar a day. The down part rises from the bottom, so it reads by height
 * as well as by color.
 */
function DayColumn({ day, title }: { day: DayBar; title: string }) {
  const total = day.upMs + day.downMs;
  const down = day.downMs ? Math.max(MIN_DOWN_SHARE, day.downMs / total) : 0;
  return (
    <div
      title={title}
      data-testid="day-bar"
      className="flex h-full min-w-0 flex-1 flex-col justify-end"
      style={{
        background: total
          ? "var(--tmx-ok)"
          : day.maintenanceMs
            ? "var(--tmx-fg-dim)"
            : "var(--tmx-primary)",
      }}
    >
      {down > 0 && (
        <div
          style={{ height: `${down * 100}%`, background: "var(--tmx-error)" }}
        />
      )}
    </div>
  );
}

interface CardProps {
  hostId: number | null;
  isVisible?: boolean;
}

export function createOnlineHistoryCard(
  api: HistoryApi,
): ComponentType<CardProps> {
  return function OnlineHistoryCard({ hostId, isVisible = true }: CardProps) {
    const { t, language } = useTranslation();
    const locale = language?.replaceAll("_", "-");
    const [result, setResult] = useState<{
      hostId: number;
      history: HostHistory | null;
    } | null>(null);

    useEffect(() => {
      if (hostId == null || !isVisible) return;
      let cancelled = false;
      const load = () =>
        api
          .history(hostId)
          .then((history) => {
            if (!cancelled) setResult({ hostId, history });
          })
          .catch(() => {
            // A failed refresh keeps what is on screen.
            if (!cancelled)
              setResult((old) =>
                old?.hostId === hostId ? old : { hostId, history: null },
              );
          });
      void load();
      const stop = runVisibleInterval(() => void load(), 60_000);
      return () => {
        cancelled = true;
        stop();
      };
    }, [hostId, isVisible]);

    const current = result?.hostId === hostId ? result : null;
    const history = current?.history;

    const download = async () => {
      if (hostId == null) return;
      try {
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        saveFile(`termix-online-${hostId}.csv`, await api.csv(hostId, zone));
      } catch {
        toast.error(t("history.downloadFailed"));
      }
    };

    const date = (ms: number) =>
      new Date(ms).toLocaleDateString(locale, {
        month: "short",
        day: "numeric",
      });
    const time = (ms: number) =>
      new Date(ms).toLocaleString(locale, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
    const dayTitle = (day: DayBar) =>
      [
        date(day.start),
        day.percent === null
          ? t(day.maintenanceMs ? "history.maintenance" : "history.noData")
          : formatPercent(day.percent),
        day.downMs ? formatDuration(day.downMs, locale) : "",
      ]
        .filter(Boolean)
        .join(" | ");
    const length = (outage: Outage) =>
      [
        formatDuration(outage.ms, locale),
        outage.unstable ? t("history.unstable") : "",
        outage.to === null ? t("history.ongoing") : "",
      ]
        .filter(Boolean)
        .join(" | ");

    const days = history
      ? dayBars(
          history.segments,
          Math.min(MAX_BARS, history.keptDays),
          history.to,
        )
      : [];

    return (
      <Card
        className="h-full"
        title={t("history.title")}
        icon={<PulseIcon className="size-icon" />}
        actions={
          history && (
            <IconButton
              variant="ghost"
              label={t("history.exportCsv")}
              onClick={() => void download()}
            >
              <DownloadIcon />
            </IconButton>
          )
        }
      >
        {!current && <LoadingState compact label={t("common.loading")} />}
        {current && !history && (
          <div role="alert" className="text-small text-error">
            {t("history.failed")}
          </div>
        )}
        {history && (
          <div className="flex min-w-0 flex-col gap-3">
            <dl className="flex gap-6">
              {RANGES.map((range) => (
                <div key={range} className="flex flex-col">
                  <dt className="text-small text-fg-dim">
                    {t("history.lastDays", { count: Number(range) })}
                  </dt>
                  <dd className="font-mono font-strong">
                    {formatPercent(history.percent[range])}
                  </dd>
                </div>
              ))}
            </dl>
            <div
              className="flex h-control w-full"
              style={{ gap: "var(--tmx-line-width)" }}
              role="img"
              aria-label={t("history.barsLabel", { count: days.length })}
            >
              {days.map((day) => (
                <DayColumn key={day.start} day={day} title={dayTitle(day)} />
              ))}
            </div>
            {history.outages.length === 0 ? (
              <p className="text-small text-fg-dim">{t("history.noOutages")}</p>
            ) : (
              <ul className="flex flex-col gap-1 text-small">
                {history.outages.map((outage) => (
                  <li
                    key={outage.from}
                    className="flex min-w-0 justify-between gap-3"
                  >
                    <span className="min-w-0 truncate">
                      {time(outage.from)}
                    </span>
                    <span className="shrink-0 text-fg-dim">
                      {length(outage)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Card>
    );
  };
}
