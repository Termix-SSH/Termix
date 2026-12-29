import { timeAgo } from "@/lib/format";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import {
  ArrowRightIcon,
  BellIcon,
  BellSlashIcon,
  CheckIcon,
  MailIcon,
  EyeIcon,
  TrashIcon,
} from "@/components/icons";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { TableLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import { ToolbarSelect } from "@/components/panel-layout";
import { RowMenuButton, type RowAction } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { useConfirm } from "@/components/surface/surface-hooks.js";
import { Table, type TableColumn } from "@/components/table";
import { UnreadDot } from "@/components/status";
import { useIsMobile } from "@/hooks/use-mobile";
import { Pane } from "@/components/pane";
import {
  SEVERITIES,
  type AlertItem,
  type Severity,
} from "../../../types/alerts/types.js";
import { AlertDetail } from "./AlertDetail";
import type { SectionRequests } from "./sections";
import { useSourceLabel } from "./format";
import { useAlertOpener } from "./open-alert";
import { SeverityIcon } from "./severity";
import type { AlertsStore } from "./store";
import { useAlertItems } from "./use-alert-items";
import { getErrorMessage } from "@/lib/error-message";

const ALL = "all";
const PAGE = 50;
const ROW_BUTTONS = ["open", "show", "read", "delete"];

/** Every alert the user got, newest first, with filters and read state. */
export function HistoryView({
  store,
  tabs: viewTabs,
  end,
  sections,
}: {
  store: AlertsStore;
  sections?: SectionRequests;
  /** The view tabs that start the action row. */
  tabs: ReactNode;
  /** Buttons for the whole page, at the far right. */
  end?: ReactNode;
}) {
  const { t, language } = useTranslation();
  const sourceLabel = useSourceLabel();
  const opener = useAlertOpener();
  const confirm = useConfirm();
  const isMobile = useIsMobile();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [severity, setSeverity] = useState<Severity | "">("");
  const [source, setSource] = useState("");
  const [sources, setSources] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [shownItem, setShownItem] = useState<AlertItem | null>(null);
  const data = useAlertItems(store, { unreadOnly, severity, source }, PAGE);
  const { api, items, version } = data;

  useEffect(() => {
    api
      .categories()
      .then((rows) =>
        setSources([...new Set(rows.map((row) => row.source))].sort()),
      )
      .catch(() => {});
  }, [api, version]);

  const setRead = (ids: number[] | "all", read: boolean) =>
    void data
      .setRead(ids, read)
      .catch((error) => toast.error(getErrorMessage(error)));

  const open = (item: AlertItem) => {
    if (!item.readAt) setRead([item.id], true);
    const openPage = opener(item);
    if (openPage) openPage();
    else setShownItem(item);
  };

  // An alert asked for by id, such as from a tapped notification.
  const [wanted, setWanted] = useState<number | null>(null);
  useEffect(() => {
    if (!sections) return;
    const read = () => {
      const id = sections.takeItem();
      if (id) setWanted(id);
    };
    read();
    return sections.subscribe(read);
  }, [sections]);
  useEffect(() => {
    const item = wanted && items.find((entry) => entry.id === wanted);
    if (!item) return;
    setWanted(null);
    open(item);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- open only reads the item and sets state
  }, [wanted, items]);

  const remove = async (item: AlertItem) => {
    const ok = await confirm({
      title: t("inbox.deleteConfirm", { title: item.title }),
      confirmLabel: t("inbox.delete"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await data.remove(item);
    } catch (error) {
      toast.error(getErrorMessage(error));
    }
  };

  const clearRead = async () => {
    const ok = await confirm({
      title: t("inbox.clearReadConfirm"),
      confirmLabel: t("inbox.delete"),
      destructive: true,
    });
    if (!ok) return;
    try {
      const count = await data.clearRead();
      toast.success(t("inbox.cleared", { count }));
    } catch (error) {
      toast.error(getErrorMessage(error));
    }
  };

  const q = query.trim().toLowerCase();
  const shown = q
    ? items.filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          (item.body ?? "").toLowerCase().includes(q) ||
          sourceLabel(item.source).toLowerCase().includes(q),
      )
    : items;

  const actionsFor = (item: AlertItem): RowAction[] => [
    ...(opener(item)
      ? [
          {
            id: "open",
            label: t("inbox.openLink"),
            icon: <ArrowRightIcon />,
            onSelect: () => open(item),
          },
        ]
      : []),
    {
      id: "show",
      label: t("inbox.view"),
      icon: <EyeIcon />,
      onSelect: () => setShownItem(item),
    },
    {
      id: "read",
      label: item.readAt ? t("inbox.markUnread") : t("inbox.markRead"),
      icon: item.readAt ? <MailIcon /> : <CheckIcon />,
      onSelect: () => setRead([item.id], !item.readAt),
    },
    {
      id: "delete",
      label: t("inbox.delete"),
      icon: <TrashIcon />,
      danger: true,
      separator: true,
      onSelect: () => void remove(item),
    },
  ];

  const columns: TableColumn<AlertItem>[] = [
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

  const anyUnread = items.some((item) => !item.readAt);
  const menu: RowAction[] = [
    ...(isMobile
      ? [
          {
            id: "read-all",
            label: t("inbox.markAllRead"),
            disabled: !anyUnread,
            onSelect: () => void setRead("all", true),
          },
        ]
      : []),
    {
      id: "clear",
      label: t("inbox.clearRead"),
      danger: true,
      separator: isMobile,
      onSelect: () => void clearRead(),
    },
  ];

  const state = data.loading ? (
    <LoadingState />
  ) : data.error ? (
    <EmptyState icon={BellIcon} title={data.error} />
  ) : (
    <EmptyState
      icon={BellIcon}
      title={
        q
          ? t("inbox.noMatches")
          : unreadOnly
            ? t("inbox.emptyUnread")
            : t("inbox.empty")
      }
    />
  );

  return (
    <TableLayout
      actions={
        <>
          {viewTabs}
          {!isMobile && (
            <Button disabled={!anyUnread} onClick={() => setRead("all", true)}>
              {t("inbox.markAllRead")}
            </Button>
          )}
        </>
      }
      end={
        <>
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder={t("inbox.search")}
          />
          <ToolbarSelect
            label={t("inbox.filterUnread")}
            value={unreadOnly ? "unread" : ALL}
            onChange={(value) => setUnreadOnly(value === "unread")}
            options={[
              { value: ALL, label: t("inbox.filterAll") },
              { value: "unread", label: t("inbox.filterUnread") },
            ]}
          />
          {!isMobile && (
            <>
              <ToolbarSelect
                label={t("inbox.anySeverity")}
                value={severity || ALL}
                onChange={(value) =>
                  setSeverity(value === ALL ? "" : (value as Severity))
                }
                options={[
                  { value: ALL, label: t("inbox.anySeverity") },
                  ...SEVERITIES.map((value) => ({
                    value,
                    label: t(`severity.${value}`),
                  })),
                ]}
              />
              <ToolbarSelect
                label={t("inbox.anySource")}
                value={source || ALL}
                onChange={(value) => setSource(value === ALL ? "" : value)}
                options={[
                  { value: ALL, label: t("inbox.anySource") },
                  ...sources.map((value) => ({
                    value,
                    label: sourceLabel(value),
                  })),
                ]}
              />
            </>
          )}
          <RowMenuButton actions={menu} label={t("history.more")} />
          {end}
        </>
      }
    >
      <Table
        columns={columns}
        rows={shown}
        rowKey={(item) => String(item.id)}
        label={t("nav.alerts")}
        openOnClick
        onRowOpen={open}
        rowActions={actionsFor}
        rowButtons={ROW_BUTTONS}
        rowUnread={(item) => !item.readAt}
        state={shown.length === 0 ? state : undefined}
      />
      {data.hasMore && !q && (
        <Pane edge="top" className="flex shrink-0 justify-center p-2">
          <Button
            onClick={() =>
              void data
                .loadMore()
                .catch((error) => toast.error(getErrorMessage(error)))
            }
          >
            {t("inbox.loadMore")}
          </Button>
        </Pane>
      )}
      {shownItem && (
        <AlertDetail
          item={shownItem}
          onClose={() => setShownItem(null)}
          onDelete={() => {
            const item = shownItem;
            setShownItem(null);
            void remove(item);
          }}
        />
      )}
    </TableLayout>
  );
}
