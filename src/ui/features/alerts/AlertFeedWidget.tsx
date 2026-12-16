import { useEffect, useState } from "react";
import { BellIcon, CheckCircleIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Checkbox } from "@/components/checkbox";
import { LoadingState } from "@/components/loading-state";
import { FormRow } from "@/components/form-row";
import { ListRow } from "@/components/list-row";
import { Pane } from "@/components/pane";
import { SeverityIcon } from "./severity";
import type { AlertItem } from "../../../types/alerts/types.js";
import type { AlertsApi } from "./api";
import { timeAgo } from "./format";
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

    useEffect(() => {
      let cancelled = false;
      api
        .items({ unread: showRead ? undefined : true, limit: maxItems })
        .then((result) => {
          if (!cancelled) setItems(result.items.slice(0, maxItems));
        })
        .catch(() => {
          if (!cancelled) setItems([]);
        });
      return () => {
        cancelled = true;
      };
    }, [maxItems, showRead, version]);

    const markRead = async (id: number) => {
      try {
        await api.setRead([id]);
        setItems((prev) =>
          (prev ?? []).flatMap((item) =>
            item.id !== id
              ? [item]
              : showRead
                ? [{ ...item, readAt: new Date().toISOString() }]
                : [],
          ),
        );
      } catch {
        // the next reload shows the real state
      }
    };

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
                  icon={<SeverityIcon severity={item.severity} />}
                  title={
                    <span className={item.readAt ? "text-fg-dim" : undefined}>
                      {item.title}
                    </span>
                  }
                  detail={timeAgo(item.createdAt, language)}
                  actions={
                    item.readAt
                      ? undefined
                      : [
                          {
                            id: "read",
                            label: t("inbox.markRead"),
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
