import { timeAgo } from "@/lib/format";
import { useEffect, useState } from "react";
import { BellIcon, CheckCircleIcon, CheckIcon } from "@/components/icons";
import { UnreadDot } from "@/components/status";
import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Checkbox } from "@/components/checkbox";
import { LoadingState } from "@/components/loading-state";
import { FormRow } from "@/components/form-row";
import { ListRow } from "@/components/list";
import { Pane } from "@/components/pane";
import { SeverityIcon } from "./severity";
import { cn } from "@/lib/utils";
import type { AlertItem } from "../../../types/alerts/types.js";
import type { AlertsApi } from "./api";
import { useAlertsVersion, type AlertsStore } from "./store";

interface AlertFeedConfig {
  maxItems: number;
  showRead: boolean;
  /** 2.8 name for showRead, still found in saved homepages. */
  showAcknowledged?: boolean;
}

export const DEFAULT_ALERT_FEED_CONFIG: AlertFeedConfig = {
  maxItems: 10,
  showRead: false,
};

function showsRead(config: Partial<AlertFeedConfig>): boolean {
  return config.showRead ?? config.showAcknowledged ?? false;
}

export function createAlertFeedWidget(api: AlertsApi, store: AlertsStore) {
  function AlertFeedWidget({
    widget,
    config,
  }: {
    widget: { title?: string | null };
    config: AlertFeedConfig;
  }) {
    const { t, language } = useTranslation();
    const version = useAlertsVersion(store);
    const maxItems = Math.max(1, config.maxItems || 10);
    const showRead = showsRead(config);
    const [items, setItems] = useState<AlertItem[] | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
      let cancelled = false;
      api
        .items({ unread: showRead ? undefined : true, limit: maxItems })
        .then((result) => {
          if (cancelled) return;
          setItems(result.items.slice(0, maxItems));
          setFailed(false);
        })
        .catch(() => {
          if (!cancelled) setFailed(true);
        });
      return () => {
        cancelled = true;
      };
    }, [maxItems, showRead, version]);

    useEffect(
      () =>
        store.onRead((ids, read) => {
          const readAt = read ? new Date().toISOString() : null;
          setItems(
            (prev) =>
              prev &&
              prev
                .map((item) =>
                  ids === "all" || ids.includes(item.id)
                    ? { ...item, readAt }
                    : item,
                )
                .filter((item) => showRead || !item.readAt),
          );
        }),
      [showRead],
    );

    useEffect(
      () =>
        store.onRemoved((ids) =>
          setItems(
            (prev) => prev && prev.filter((item) => !ids.includes(item.id)),
          ),
        ),
      [],
    );

    const markRead = async (id: number) => {
      try {
        const { count } = await api.setRead([id]);
        store.setUnread(count);
        store.markedRead([id], true);
      } catch {
        // the next reload shows the real state
      }
    };

    // Never "All clear" for a list that could not be read.
    if (failed && !items?.length) {
      return (
        <div className="flex h-full w-full items-center justify-center p-3 text-center text-small text-error">
          {t("widget.loadError")}
        </div>
      );
    }

    if (items === null) {
      return <LoadingState compact label={t("widget.loading")} />;
    }

    return (
      <div className="flex h-full w-full flex-col overflow-hidden">
        <div className="flex h-row shrink-0 items-center gap-2 px-2 text-fg-dim">
          <BellIcon className="size-icon" />
          <span className="truncate">{widget.title || t("widget.name")}</span>
        </div>
        <Pane edge="top" className="flex min-h-0 flex-1 flex-col">
          {items.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2">
              <CheckCircleIcon className="size-icon text-ok" />
              <span className="text-fg-dim">{t("widget.allClear")}</span>
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-auto">
              {items.map((item) => (
                <ListRow
                  key={item.id}
                  unread={!item.readAt}
                  title={
                    <span className="flex min-w-0 items-center gap-2">
                      <UnreadDot unread={!item.readAt} />
                      <SeverityIcon severity={item.severity} />
                      <span
                        className={cn(
                          "truncate",
                          item.readAt ? "text-fg-dim" : "font-strong",
                        )}
                      >
                        {item.title}
                      </span>
                    </span>
                  }
                  detail={timeAgo(item.createdAt, language)}
                  menuButtons
                  menu={
                    item.readAt
                      ? undefined
                      : [
                          {
                            id: "read",
                            label: t("inbox.markRead"),
                            icon: <CheckIcon />,
                            onSelect: () => void markRead(item.id),
                          },
                        ]
                  }
                />
              ))}
            </div>
          )}
        </Pane>
      </div>
    );
  }
  return AlertFeedWidget;
}

export function AlertFeedEditForm({
  config,
  onChange,
}: {
  config: AlertFeedConfig;
  onChange: (config: AlertFeedConfig) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <FormRow label={t("widget.maxItems")}>
        <Input
          type="number"
          min={1}
          max={50}
          value={config.maxItems}
          onChange={(e) =>
            onChange({
              ...config,
              maxItems: Math.min(50, Math.max(1, Number(e.target.value))),
            })
          }
        />
      </FormRow>
      <FormRow label={t("widget.showRead")}>
        <span className="flex min-h-control items-center">
          <Checkbox
            aria-label={t("widget.showRead")}
            checked={showsRead(config)}
            onCheckedChange={(checked) =>
              onChange({
                ...config,
                showRead: checked === true,
                showAcknowledged: undefined,
              })
            }
          />
        </span>
      </FormRow>
    </div>
  );
}

/** The widget's name in the homepage add menu, in this plugin's locale. */
export function AlertFeedLabel({ part }: { part: "name" | "description" }) {
  const { t } = useTranslation();
  return <>{t(part === "name" ? "widget.name" : "widget.description")}</>;
}
