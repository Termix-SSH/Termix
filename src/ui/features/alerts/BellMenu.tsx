import { timeAgo } from "@/lib/format";
import { useTranslation } from "@/app-api";
import { useAlertOpener } from "./open-alert";
import { Button, IconButton } from "@/components/button";
import {
  ArrowRightIcon,
  BellIcon,
  CheckIcon,
  MailIcon,
} from "@/components/icons";
import { UnreadDot } from "@/components/status";
import { List, ListRow } from "@/components/list";
import { kit } from "@/components/kit-looks";
import { LoadingState } from "@/components/loading-state";
import { EmptyState } from "@/components/empty-state";
import { Card } from "@/components/card";
import { cn } from "@/lib/utils";
import type { AlertItem } from "../../../types/alerts/types.js";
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
  const opener = useAlertOpener();
  const { items, loading, error, setRead } = useAlertItems(
    store,
    FILTERS,
    limit,
  );
  const unread = items.some((item) => !item.readAt);

  const open = (item: AlertItem) => {
    if (!item.readAt) void setRead([item.id], true).catch(() => {});
    (opener(item) ?? onOpenPage)();
  };

  const list = (
    <List
      label={t("nav.alerts")}
      endLine={!title}
      className={
        title ? `max-h-dialog overflow-y-auto ${kit.content}` : undefined
      }
      empty={
        loading ? (
          <LoadingState />
        ) : error ? (
          <EmptyState title={error} />
        ) : (
          <EmptyState icon={BellIcon} title={t("inbox.empty")} />
        )
      }
    >
      {!(loading || error) &&
        items.map((item) => (
          <ListRow
            key={item.id}
            data-menu-close=""
            tabIndex={-1}
            className="h-auto min-h-row py-1 pointer-coarse:h-auto pointer-coarse:min-h-touch"
            onSelect={() => open(item)}
            title={
              <button
                type="button"
                onClick={() => open(item)}
                className={cn(
                  "flex w-full min-w-0 items-center gap-2 rounded-control text-start outline-none",
                  kit.focusHover,
                  !item.readAt && "font-strong",
                )}
              >
                <UnreadDot unread={!item.readAt} />
                <SeverityIcon severity={item.severity} />
                <span className="min-w-0">
                  <span className="line-clamp-2 whitespace-normal">
                    {item.title}
                  </span>
                  <time
                    dateTime={item.createdAt}
                    className="block font-normal text-small text-fg-dim"
                  >
                    {timeAgo(item.createdAt, language)}
                  </time>
                </span>
              </button>
            }
            unread={!item.readAt}
            menuButtons
            menu={[
              {
                id: "read",
                label: t(item.readAt ? "inbox.markUnread" : "inbox.markRead"),
                icon: item.readAt ? <MailIcon /> : <CheckIcon />,
                onSelect: () =>
                  void setRead([item.id], !item.readAt).catch(() => {}),
              },
            ]}
          />
        ))}
    </List>
  );
  const actions = (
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
    <div
      className="flex min-w-0 flex-col gap-2 p-2"
      data-testid="alerts-bell-menu"
    >
      <div className="px-1 font-strong">{t("nav.alerts")}</div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {actions}
      </div>
      {list}
    </div>
  );
}
