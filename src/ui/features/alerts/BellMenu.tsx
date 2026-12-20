import { useTabs, useTranslation } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import { BellIcon, CheckIcon, ArrowRightIcon } from "@/components/icons";
import { RowContextMenu, RowMenuButton } from "@/components/row-actions";
import { LoadingState } from "@/components/loading-state";
import { EmptyState } from "@/components/empty-state";
import { Pane } from "@/components/pane";
import { Card } from "@/components/card";
import { menuButtonClass } from "@/components/menu-styles";
import { cn } from "@/lib/utils";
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

  const list = (
    <>
      {loading ? (
        <LoadingState />
      ) : error ? (
        <EmptyState title={error} />
      ) : items.length === 0 ? (
        <EmptyState icon={BellIcon} title={t("inbox.empty")} />
      ) : (
        <ul aria-label={t("nav.alerts")} className="p-1">
          {items.map((item) => {
            const actions = [
              {
                id: "read",
                label: t(item.readAt ? "inbox.markUnread" : "inbox.markRead"),
                onSelect: () =>
                  void setRead([item.id], !item.readAt).catch(() => {}),
              },
            ];
            return (
              <RowContextMenu key={item.id} actions={actions}>
                <li data-slot="list-row" className="flex items-center gap-1">
                  <button
                    type="button"
                    data-menu-close
                    onClick={() => open(item)}
                    className={cn(menuButtonClass, "min-w-0 flex-1")}
                  >
                    <SeverityIcon severity={item.severity} />
                    <span
                      className={
                        item.readAt
                          ? "flex-1 truncate"
                          : "flex-1 truncate font-strong"
                      }
                    >
                      {item.title}
                    </span>
                    <span className="shrink-0 text-small text-fg-dim">
                      {timeAgo(item.createdAt, language)}
                    </span>
                  </button>
                  <RowMenuButton actions={actions} />
                </li>
              </RowContextMenu>
            );
          })}
        </ul>
      )}
    </>
  );
  const footer = (
    <>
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
    </>
  );

  // In a dashboard card the card draws the box and pins the buttons.
  if (!title)
    return (
      <Card
        flush
        className="min-h-0 flex-1"
        data-testid="alerts-bell-menu"
        actions={
          <>
            <IconButton
              label={t("inbox.markAllRead")}
              disabled={!unread}
              onClick={() => void setRead("all", true).catch(() => {})}
            >
              <CheckIcon />
            </IconButton>
            <IconButton label={t("bell.openPage")} onClick={onOpenPage}>
              <ArrowRightIcon />
            </IconButton>
          </>
        }
      >
        {list}
      </Card>
    );

  return (
    <div className="flex flex-col" data-testid="alerts-bell-menu">
      <div className="flex h-tool-row shrink-0 items-center px-3 font-strong">
        {t("nav.alerts")}
      </div>
      <Pane area="frame" edge="top" className="min-h-0 flex-1 overflow-y-auto">
        {list}
      </Pane>
      <Pane
        area="frame"
        edge="top"
        className="flex h-action-row shrink-0 items-center justify-between gap-2 px-2 pointer-coarse:h-auto pointer-coarse:min-h-action-row pointer-coarse:py-1"
      >
        {footer}
      </Pane>
    </div>
  );
}
