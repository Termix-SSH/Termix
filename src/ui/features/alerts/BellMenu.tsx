import { useTabs, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { BellIcon, CheckIcon } from "@/components/icons";
import { ListRow } from "@/components/list-row";
import { LoadingState } from "@/components/loading-state";
import { EmptyState } from "@/components/empty-state";
import { Pane } from "@/components/pane";
import type { AlertItem } from "../../../types/alerts/types.js";
import { timeAgo } from "./format";
import { SeverityIcon } from "./severity";
import type { AlertsStore } from "./store";
import { useAlertItems } from "./use-alert-items";

const FILTERS = { unreadOnly: false, severity: "", source: "" } as const;

/**
 * The bell's menu: the newest alerts with mark read, and a way to the full
 * page. Rows and buttons that leave the menu carry data-menu-close so the
 * shell closes it.
 */
export function BellMenu({
  store,
  onOpenPage,
  limit = 8,
  title = true,
}: {
  store: AlertsStore;
  onOpenPage: () => void;
  limit?: number;
  /** Off inside a dashboard card, which has its own title. */
  title?: boolean;
}) {
  const { t, language } = useTranslation();
  const tabs = useTabs();
  const { items, loading, error, setRead } = useAlertItems(
    store,
    FILTERS,
    limit,
  );
  const unread = items.some((item) => !item.readAt);

  const open = (item: AlertItem) => {
    if (!item.readAt) void setRead([item.id], true).catch(() => {});
    if (item.link?.tab) tabs.openSingletonTab(item.link.tab);
    else onOpenPage();
  };

  return (
    <div className="flex flex-col" data-testid="alerts-bell-menu">
      {title && (
        <div className="flex h-tool-row shrink-0 items-center px-3 font-strong">
          {t("nav.alerts")}
        </div>
      )}
      <Pane
        edge={title ? "top" : "none"}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {loading ? (
          <LoadingState />
        ) : error ? (
          <EmptyState title={error} />
        ) : items.length === 0 ? (
          <EmptyState icon={BellIcon} title={t("inbox.empty")} />
        ) : (
          <div role="listbox" aria-label={t("nav.alerts")}>
            {items.map((item) => (
              <div key={item.id} data-menu-close>
                <ListRow
                  icon={<SeverityIcon severity={item.severity} />}
                  title={
                    <span className={item.readAt ? undefined : "font-strong"}>
                      {item.title}
                    </span>
                  }
                  detail={timeAgo(item.createdAt, language)}
                  onSelect={() => open(item)}
                  actions={[
                    {
                      id: "read",
                      label: item.readAt
                        ? t("inbox.markUnread")
                        : t("inbox.markRead"),
                      onSelect: () =>
                        void setRead([item.id], !item.readAt).catch(() => {}),
                    },
                  ]}
                />
              </div>
            ))}
          </div>
        )}
      </Pane>
      <Pane
        edge="top"
        className="flex h-action-row shrink-0 items-center justify-between gap-2 px-2 pointer-coarse:h-auto pointer-coarse:min-h-action-row pointer-coarse:py-1"
      >
        <Button
          variant="ghost"
          disabled={!unread}
          onClick={() => void setRead("all", true).catch(() => {})}
        >
          <CheckIcon />
          {t("inbox.markAllRead")}
        </Button>
        <Button data-menu-close onClick={onOpenPage}>
          {t("bell.openPage")}
        </Button>
      </Pane>
    </div>
  );
}
