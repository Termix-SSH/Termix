import { serverMessage } from "@/lib/error-message";
import { useCardSettings } from "@/features/host-metrics/card-settings-context.js";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Card } from "@/components/card";
import { SearchBox } from "@/components/search-box";
import { ButtonGroup } from "@/components/button";
import { Table, type TableColumn, type TableSort } from "@/components/table";
import type { RowAction } from "@/components/row-actions";
import { useCarefulConfirm } from "@/components/surface/careful-confirm";
import { copyToClipboard } from "@/lib/clipboard";
import { type ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import {
  CopyIcon,
  ListUnorderedIcon,
  StopIcon,
  XCircleIcon,
} from "@/components/icons";
import { useTranslation, useHost } from "@/app-api";
import { useHostMetricsApi } from "../host-metrics-api";
import { canMaintain } from "../upkeep/upkeep-hosts";
import {
  type Proc,
  type ProcColumn,
  type ProcRow,
  viewProcesses,
} from "../process-view";

const SIGNALS = ["TERM", "KILL", "HUP", "INT", "STOP", "CONT"] as const;
type Signal = (typeof SIGNALS)[number];
const DEFAULT_SORT: TableSort = { column: "cpu", direction: "desc" };

/** Sends a signal to a process after the user says yes. */
function useProcessSignal(hostId: number | null) {
  const { t } = useTranslation();
  const api = useHostMetricsApi();
  const { confirm } = useCarefulConfirm(hostId);
  return async (proc: Proc, signal: Signal) => {
    if (hostId == null) return;
    const names = { signal, name: proc.command, pid: proc.pid };
    const ok = await confirm({
      title: t("hostMetrics.process.confirmTitle", names),
      description: t("hostMetrics.process.confirmBody", names),
      confirmLabel: t("hostMetrics.process.send"),
      cancelLabel: t("common.cancel"),
      destructive: signal === "TERM" || signal === "KILL",
    });
    if (!ok) return;
    try {
      const result = await api.managerPost<{ ok: boolean; error?: string }>(
        hostId,
        "process-signal",
        { pid: Number(proc.pid), signal, name: proc.command },
      );
      if (result.ok) toast.success(t("hostMetrics.process.sent", names));
      else
        toast.error(t("hostMetrics.process.failed", names), {
          description: result.error,
        });
    } catch (error) {
      toast.error(t("hostMetrics.process.failed", names), {
        description: serverMessage(error),
      });
    }
  };
}

export function ProcessesCard({
  metrics,
  hostId = null,
}: {
  metrics: ServerMetrics | null;
  hostId?: number | null;
}) {
  const { t } = useTranslation();
  const settings = useCardSettings();
  const procs = metrics?.processes;
  const top = procs?.top;
  const [sort, setSort] = useState<TableSort | null>(DEFAULT_SORT);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"list" | "tree">("list");
  const send = useProcessSignal(hostId);
  const active = sort ?? DEFAULT_SORT;
  const host = useHost(hostId ?? undefined);
  // Windows has no signals to send, and sending one needs edit access.
  const signals =
    metrics?.system?.platform === "windows" || (host && !canMaintain(host))
      ? []
      : SIGNALS;
  const rows = useMemo(
    () =>
      viewProcesses(
        top ?? [],
        { column: active.column as ProcColumn, direction: active.direction },
        query,
        view === "tree",
      ),
    [top, active.column, active.direction, query, view],
  );

  const columns: TableColumn<ProcRow>[] = [
    {
      id: "pid",
      header: t("hostMetrics.processesPid"),
      cell: (row) => row.proc.pid,
      sortValue: (row) => Number(row.proc.pid),
      // Room for seven digit ids.
      width: 88,
      align: "end",
      mono: true,
      dim: true,
    },
    {
      id: "cpu",
      header: t("hostMetrics.processesCpu"),
      cell: (row) => row.proc.cpu,
      sortValue: (row) => Number(row.proc.cpu),
      width: 88,
      align: "end",
      mono: true,
    },
    {
      id: "mem",
      header: t("hostMetrics.processesMem"),
      cell: (row) => row.proc.mem,
      sortValue: (row) => Number(row.proc.mem),
      width: 88,
      align: "end",
      mono: true,
    },
    {
      id: "command",
      header: t("hostMetrics.processesCommand"),
      cell: (row) => (
        <span
          className="block truncate"
          style={{ paddingLeft: `${row.depth}em` }}
        >
          {row.proc.command}
        </span>
      ),
      title: (row) => row.proc.command,
      sortValue: (row) => row.proc.command,
      minWidth: 120,
    },
  ];

  const actions = (row: ProcRow): RowAction[] => [
    {
      id: "copy-pid",
      label: t("hostMetrics.process.copyPid"),
      icon: <CopyIcon />,
      onSelect: () => void copyToClipboard(row.proc.pid),
    },
    {
      id: "copy-name",
      label: t("hostMetrics.process.copyName"),
      icon: <CopyIcon />,
      onSelect: () => void copyToClipboard(row.proc.command),
    },
    ...signals.map((signal, index): RowAction => ({
      id: `signal-${signal}`,
      label: t(`hostMetrics.process.signal.${signal}`),
      icon:
        signal === "KILL" ? (
          <XCircleIcon />
        ) : signal === "TERM" ? (
          <StopIcon />
        ) : undefined,
      danger: signal === "KILL",
      separator: index === 0 || index === 2,
      disabled: hostId == null,
      onSelect: () => void send(row.proc, signal),
    })),
  ];

  const summary =
    settings.showDetails !== false && procs?.total != null
      ? procs.running == null
        ? t("hostStatsNotes.processesTotal", { total: procs.total })
        : t("hostMetrics.processesSummary", {
            total: procs.total,
            running: procs.running,
          })
      : null;

  return (
    <Card
      title={t("hostMetrics.processes")}
      icon={<ListUnorderedIcon className="size-icon" />}
      actions={
        summary && (
          <span className="truncate text-small text-fg-dim tabular-nums">
            {summary}
          </span>
        )
      }
      toolbar={
        <>
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder={t("hostMetrics.processesSearch")}
            className="min-w-0 flex-1"
          />
          <ButtonGroup
            label={t("hostMetrics.processesView")}
            value={view}
            onChange={(next) => setView(next === "tree" ? "tree" : "list")}
            items={[
              { value: "list", label: t("hostMetrics.processesList") },
              { value: "tree", label: t("hostMetrics.processesTree") },
            ]}
          />
        </>
      }
      flush
      scroll={false}
      maxBodyHeight={420}
    >
      <Table
        label={t("hostMetrics.processes")}
        columns={columns}
        rows={rows}
        rowKey={(row) => row.proc.pid}
        sort={sort}
        onSortChange={setSort}
        presorted
        rowActions={actions}
        state={
          <div className="p-6 text-center text-normal text-fg-dim">
            {!top || top.length === 0
              ? t("hostMetrics.noProcessesFound")
              : t("hostMetrics.processesNoMatch")}
          </div>
        }
      />
    </Card>
  );
}
