import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { AddButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { BellSlashIcon, UnmuteIcon } from "@/components/icons";
import { TableLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import type { RowAction } from "@/components/row-actions";
import { Table, type TableColumn } from "@/components/table";
import { useConfirm } from "@/components/surface/surface-hooks";
import { useIsMobile } from "@/hooks/use-mobile";
import { getErrorMessage } from "@/lib/error-message";
import type { AlertsApi, MaintenanceEntry } from "./api";
import {
  useMaintenanceVersion,
  type MaintenanceStore,
} from "./maintenance-store";
import { formatWhen } from "./maintenance-targets";
import { windowText } from "@/features/alerts/schedule-text";
import { LoadFailed } from "./LoadFailed";

const ROW_BUTTONS = ["end"];

/** The windows that mute alerts: what, when, who and why. */
export function MaintenanceView({
  api,
  store,
  tabs,
  end,
}: {
  api: AlertsApi;
  store: MaintenanceStore;
  tabs: ReactNode;
  end?: ReactNode;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const isMobile = useIsMobile();
  const version = useMaintenanceVersion(store);
  const [rows, setRows] = useState<MaintenanceEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await api.maintenance());
      setLoadError(null);
    } catch (failure) {
      setLoadError(getErrorMessage(failure));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const targetOf = (row: MaintenanceEntry) =>
    row.folder
      ? t("maintenance.folderTarget", { folder: row.folder })
      : (row.hostName ?? t("maintenance.goneHost"));

  const whenOf = (row: MaintenanceEntry) =>
    row.repeat
      ? windowText(row.repeat, t)
      : t("maintenance.untilTime", {
          until: formatWhen(row.endsAt!),
        });

  const remove = async (row: MaintenanceEntry) => {
    const ok = await confirm({
      title: t("maintenance.endConfirm", { name: targetOf(row) }),
      confirmLabel: t("maintenance.end"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.unmute(row.id);
      store.changed();
    } catch (failure) {
      toast.error(getErrorMessage(failure));
    }
  };

  const columns: TableColumn<MaintenanceEntry>[] = [
    {
      id: "target",
      header: t("maintenance.target"),
      width: isMobile ? 160 : 240,
      sortValue: targetOf,
      cell: (row) => (
        <span className={row.active ? "truncate font-strong" : "truncate"}>
          {targetOf(row)}
        </span>
      ),
    },
    {
      id: "when",
      header: t("maintenance.when"),
      width: isMobile ? 200 : 320,
      sortValue: whenOf,
      cell: (row) => (
        <span className="truncate">
          {row.active && row.until
            ? t("maintenance.activeUntil", {
                until: formatWhen(row.until),
              })
            : whenOf(row)}
        </span>
      ),
    },
    {
      id: "by",
      header: t("maintenance.by"),
      width: 140,
      dim: true,
      sortValue: (row) => row.createdBy,
      cell: (row) => row.createdBy,
    },
    {
      id: "reason",
      header: t("maintenance.reason"),
      width: 240,
      dim: true,
      cell: (row) => <span className="truncate">{row.reason ?? ""}</span>,
    },
  ];

  const actionsFor = (row: MaintenanceEntry): RowAction[] =>
    row.canRemove
      ? [
          {
            id: "end",
            label: t("maintenance.end"),
            icon: <UnmuteIcon />,
            danger: true,
            onSelect: () => void remove(row),
          },
        ]
      : [];

  return (
    <TableLayout
      actions={
        <>
          {tabs}
          <AddButton
            variant="primary"
            label={t("maintenance.add")}
            onClick={() => store.open({})}
            compact={isMobile}
          />
        </>
      }
      end={end}
    >
      <Table
        columns={columns}
        rows={rows}
        rowKey={(row) => String(row.id)}
        label={t("sections.maintenance")}
        rowActions={actionsFor}
        rowButtons={ROW_BUTTONS}
        state={
          loading ? (
            <LoadingState />
          ) : loadError && rows.length === 0 ? (
            <LoadFailed
              icon={BellSlashIcon}
              error={loadError}
              onRetry={() => void load()}
            />
          ) : rows.length === 0 ? (
            <EmptyState icon={BellSlashIcon} title={t("maintenance.empty")} />
          ) : undefined
        }
      />
    </TableLayout>
  );
}
