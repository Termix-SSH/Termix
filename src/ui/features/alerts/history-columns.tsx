import type { TranslateFn } from "@/app-api";
import { BellSlashIcon } from "@/components/icons";
import { UnreadDot } from "@/components/status";
import type { TableColumn } from "@/components/table";
import { timeAgo } from "@/lib/format";
import { SEVERITIES, type AlertItem } from "../../../types/alerts/types.js";
import { SeverityIcon } from "./severity";

/** The columns of the alert history table. A phone shows the title and age. */
export function historyColumns({
  t,
  language,
  isMobile,
  sourceLabel,
}: {
  t: TranslateFn;
  language: string;
  isMobile: boolean;
  sourceLabel: (source: string) => string;
}): TableColumn<AlertItem>[] {
  return [
    {
      id: "title",
      header: t("history.alert"),
      width: isMobile ? 220 : 420,
      sortValue: (item) => item.title,
      title: (item) => item.title,
      cell: (item) => {
        const failed = (item.deliveries ?? []).filter((entry) => !entry.ok);
        return (
          <span className="flex min-w-0 items-center gap-2">
            <UnreadDot unread={!item.readAt} />
            <SeverityIcon severity={item.severity} />
            <span
              className={
                item.readAt
                  ? "min-w-0 truncate"
                  : "min-w-0 truncate font-strong"
              }
            >
              {item.title}
            </span>
            {failed.length > 0 && (
              <span className="shrink-0 text-small text-error">
                {t("inbox.deliveryFailed", { count: failed.length })}
              </span>
            )}
            {item.muted && (
              <span
                role="img"
                aria-label={t("inbox.muted")}
                title={t("inbox.muted")}
                className="flex shrink-0 text-fg-dim"
              >
                <BellSlashIcon className="size-3" />
              </span>
            )}
          </span>
        );
      },
    },
    ...(isMobile
      ? []
      : [
          {
            id: "source",
            header: t("history.source"),
            width: 160,
            dim: true,
            sortValue: (item: AlertItem) => sourceLabel(item.source),
            cell: (item: AlertItem) => sourceLabel(item.source),
          },
          {
            id: "severity",
            header: t("history.severity"),
            width: 110,
            dim: true,
            sortValue: (item: AlertItem) => SEVERITIES.indexOf(item.severity),
            cell: (item: AlertItem) => t(`severity.${item.severity}`),
          },
        ]),
    {
      id: "time",
      header: t("history.time"),
      width: isMobile ? 100 : 140,
      dim: true,
      sortValue: (item) => item.id,
      cell: (item) => timeAgo(item.createdAt, language),
    },
  ];
}
