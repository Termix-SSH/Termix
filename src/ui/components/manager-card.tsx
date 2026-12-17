import { RefreshIcon } from "@/components/spinner";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertIcon, SearchIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { MetricCard } from "@/components/metric-card";

interface ManagerCardError {
  message: string;
  code?: string;
}

/** The frame a host manager card draws: title, refresh, error and empty states. */
export function ManagerCardShell({
  title,
  icon,
  loading,
  error,
  onRefresh,
  empty,
  emptyMessage,
  children,
  headerExtra,
}: {
  title: string;
  icon: ReactNode;
  loading: boolean;
  error: ManagerCardError | null;
  onRefresh: () => void;
  empty?: boolean;
  emptyMessage?: string;
  children: ReactNode;
  headerExtra?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <MetricCard
      title={title}
      icon={icon}
      scroll
      action={
        <div className="flex items-center gap-1">
          {headerExtra}
          <button
            onClick={onRefresh}
            className="flex size-6 items-center justify-center text-fg-dim hover:text-fg"
            title={t("managerCard.refresh")}
            aria-label={t("managerCard.refresh")}
          >
            <RefreshIcon busy={Boolean(loading)} className="size-3" />
          </button>
        </div>
      }
    >
      {error ? (
        <div className="flex flex-col items-center gap-2 py-6 text-center">
          <AlertIcon className="size-6 text-warn" />
          <span className="text-small text-fg-dim">{error.message}</span>
          {error.code === "SUDO_REQUIRED" && (
            <span className="text-small text-fg-dim">
              {t("managerCard.sudoHint")}
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={onRefresh}
            className="mt-1"
          >
            {t("managerCard.retry")}
          </Button>
        </div>
      ) : empty ? (
        <div className="flex items-center justify-center py-6 text-small text-fg-dim">
          {emptyMessage ?? t("managerCard.noData")}
        </div>
      ) : (
        children
      )}
    </MetricCard>
  );
}

/** The filter box above a manager card's list. */
export function ManagerSearch({
  value,
  onChange,
  placeholder,
  count,
  extra,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  count?: number;
  extra?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="mb-2 flex items-center gap-1">
      <div className="relative flex-1">
        <SearchIcon className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-fg-dim" />
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder ?? t("managerCard.filter")}
          className="h-control w-full border border-line bg-frame pl-6 pr-2 text-small outline-none focus:ring-1 focus:ring-focus"
        />
      </div>
      {count != null && (
        <span className="shrink-0 text-small tabular-nums text-fg-dim">
          {count}
        </span>
      )}
      {extra}
    </div>
  );
}
