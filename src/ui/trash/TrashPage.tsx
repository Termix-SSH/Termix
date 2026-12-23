import "@/i18n/parts/trash";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  getTrash,
  purgeTrash,
  type TrashArea,
  type TrashItem,
} from "@/api/trash-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import {
  FileDirectoryIcon,
  KeyIcon,
  ServerIcon,
  TrashIcon,
  UndoIcon,
} from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import type { RowAction } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { SubPage } from "@/components/sub-page";
import { useConfirm } from "@/components/surface/surface-scope";
import { Table, type TableColumn } from "@/components/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { usePermissions } from "@/hooks/use-permissions";
import { shortDate } from "@/lib/format";
import { restoreItems } from "./delete-flow";

const ICONS = {
  host: ServerIcon,
  folder: FileDirectoryIcon,
  credential: KeyIcon,
};

function matches(item: TrashItem, query: string): boolean {
  const wanted = query.trim().toLocaleLowerCase();
  if (!wanted) return true;
  return [item.name, item.detail, item.folder].some((value) =>
    value?.toLocaleLowerCase().includes(wanted),
  );
}

/** What was deleted here and can still come back. */
export function TrashPage({
  area,
  onBack,
}: {
  area: TrashArea;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const mobile = useIsMobile();
  const { has } = usePermissions();
  const [items, setItems] = useState<TrashItem[]>([]);
  const [days, setDays] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(new Set<string>());

  const reload = useCallback(async () => {
    try {
      const answer = await getTrash(area);
      setItems(answer.items);
      setDays(answer.days);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [area]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const shown = useMemo(
    () => items.filter((item) => matches(item, query)),
    [items, query],
  );
  const chosen = shown.filter((item) => selected.has(String(item.id)));
  const canRestore = has(`${area}.create`);
  const canDelete = has(`${area}.delete`);

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
      setSelected(new Set());
      await reload();
    }
  };

  // Newest first, as listed: restoreItems starts with the last one.
  const restore = (list: TrashItem[]) =>
    run(() => restoreItems(area, list.map((item) => item.id).reverse()));

  const purge = async (list: TrashItem[] | null) => {
    const ok = await confirm({
      title: !list
        ? t("trash.emptyConfirm")
        : list.length === 1
          ? t("trash.purgeOne", { name: list[0].name })
          : t("trash.purgeMany", { count: list.length }),
      description: t("trash.gone"),
      confirmLabel: t("trash.forGood"),
    });
    if (!ok) return;
    await run(async () => {
      try {
        const { deleted } = await purgeTrash(
          area,
          list?.map((item) => item.id),
        );
        toast.success(t("trash.purged", { count: deleted }));
      } catch {
        toast.error(t("trash.purgeFailed"));
      }
    });
  };

  const actionsFor = (item: TrashItem): RowAction[] => [
    ...(canRestore
      ? [
          {
            id: "restore",
            label: t("trash.restore"),
            icon: <UndoIcon />,
            onSelect: () => void restore([item]),
          },
        ]
      : []),
    ...(canDelete
      ? [
          {
            id: "purge",
            label: t("trash.forGood"),
            icon: <TrashIcon />,
            danger: true,
            separator: true,
            onSelect: () => void purge([item]),
          },
        ]
      : []),
  ];

  const detail = (item: TrashItem) =>
    item.kind === "folder"
      ? t("manage.hostCount", { count: item.hosts ?? 0 })
      : (item.detail ?? "-");
  const deleted = (item: TrashItem) =>
    item.deletedBy
      ? t("trash.deletedBy", {
          date: shortDate(item.deletedAt),
          name: item.deletedBy,
        })
      : (shortDate(item.deletedAt) ?? "-");
  const until = (item: TrashItem) => shortDate(item.expiresAt) ?? "-";
  const nameCell = (item: TrashItem) => {
    const Icon = ICONS[item.kind];
    return (
      <div className="flex min-w-0 items-center gap-2">
        <Icon className="size-icon shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="truncate">{item.name}</div>
          {mobile && (
            <div className="truncate text-small text-fg-dim">
              {t("trash.keptUntil", { date: until(item) })}
            </div>
          )}
        </div>
      </div>
    );
  };

  const columns: TableColumn<TrashItem>[] = [
    {
      id: "name",
      header: t("hostsPage.name"),
      width: 180,
      sortValue: (item) => item.name.toLocaleLowerCase(),
      cell: nameCell,
    },
    {
      id: "detail",
      header: t(area === "hosts" ? "hostsPage.address" : "trash.user"),
      width: 140,
      sortValue: detail,
      cell: detail,
    },
    {
      id: "folder",
      header: t("hostsPage.folder"),
      width: 120,
      sortValue: (item) => item.folder ?? "",
      cell: (item) => item.folder || "-",
    },
    {
      id: "deleted",
      header: t("trash.deleted"),
      width: 140,
      sortValue: (item) => item.deletedAt,
      cell: deleted,
    },
    {
      id: "until",
      header: t("trash.until"),
      minWidth: 100,
      sortValue: (item) => item.expiresAt ?? "",
      cell: until,
    },
  ];

  return (
    <SubPage
      onBack={onBack}
      title={t("trash.title")}
      scroll={false}
      actions={
        <>
          {chosen.length > 0 && canRestore && (
            <Button disabled={busy} onClick={() => void restore(chosen)}>
              {t("trash.restoreSelected", { count: chosen.length })}
            </Button>
          )}
          {chosen.length > 0 && canDelete && (
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => void purge(chosen)}
            >
              {t("trash.purgeSelected", { count: chosen.length })}
            </Button>
          )}
          {chosen.length === 0 && items.length > 0 && canDelete && (
            <Button disabled={busy} onClick={() => void purge(null)}>
              {t("trash.empty")}
            </Button>
          )}
        </>
      }
      toolbar={
        <>
          <SearchBox value={query} onChange={setQuery} />
          {!mobile && !loading && !failed && (
            <span className="max-w-1/2 shrink-0 truncate text-small text-fg-dim">
              {days > 0 ? t("trash.about", { count: days }) : t("trash.off")}
            </span>
          )}
        </>
      }
    >
      <Table
        columns={mobile ? columns.slice(0, 1) : columns}
        rows={shown}
        tall={mobile}
        rowKey={(item) => String(item.id)}
        label={t("trash.title")}
        selected={selected}
        onSelectedChange={setSelected}
        rowActions={actionsFor}
        state={
          loading ? (
            <LoadingState />
          ) : (
            <EmptyState
              icon={TrashIcon}
              title={t(
                failed
                  ? "trash.loadFailed"
                  : items.length
                    ? "trash.noMatch"
                    : days > 0
                      ? "trash.none"
                      : "trash.off",
              )}
              hint={
                !failed && !items.length && days > 0
                  ? t(`trash.noneHint.${area}`, { count: days })
                  : undefined
              }
            />
          )
        }
      />
    </SubPage>
  );
}
