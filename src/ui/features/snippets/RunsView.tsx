import type { StatusTone } from "@/components/status-tone";
import { formatDateTime } from "@/lib/format";
import { runVisibleInterval } from "@/lib/visible-interval";
import { useCallback, useEffect, useState } from "react";
import { useTranslation as useCoreTranslation } from "react-i18next";
import { useTranslation } from "@/app-api";
import { ButtonGroup } from "@/components/button";
import { ListBadge } from "@/components/list";
import { HistoryIcon } from "@/components/icons";
import { EmptyState } from "@/components/empty-state";
import { ErrorLine } from "@/components/form-row";
import { LoadingState } from "@/components/loading-state";
import { SubPage } from "@/components/sub-page";
import { ActionRow, Pane } from "@/components/pane";
import { StatusBadge } from "@/components/status";
import { Table, type TableColumn } from "@/components/table";
import type {
  HostRun,
  HostRunState,
  SnippetRun,
  SnippetsApi,
} from "./snippets-api";
import { apiErrorMessage } from "@/lib/error-message";

const POLL_MS = 2000;

const HOST_TONE: Record<HostRunState, StatusTone> = {
  waiting: "idle",
  running: "info",
  ok: "ok",
  failed: "bad",
  skipped: "idle",
};

function runTone(run: SnippetRun): StatusTone {
  if (run.state === "running") return "info";
  if (run.state === "stopped") return "warn";
  if (run.error) return "bad";
  return run.hosts.some((h) => h.state === "failed") ? "bad" : "ok";
}

function seconds(ms: number | null): string {
  return ms === null ? "" : `${(ms / 1000).toFixed(1)}s`;
}

/** The last many-host runs, and each host's result in one of them. */
export function RunsView({
  client,
  nav,
  openRunId,
  onOpenRun,
}: {
  client: SnippetsApi;
  nav: React.ReactNode;
  openRunId: string | null;
  onOpenRun: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  // The schedule part's strings are core's, not in the feature's namespace.
  const { t: ts } = useCoreTranslation("translation", {
    keyPrefix: "features.snippets.schedule",
  });
  const [runs, setRuns] = useState<SnippetRun[] | null>(null);
  // The open run, which unlike the list has each host's output.
  const [detail, setDetail] = useState<SnippetRun | null>(null);
  const [error, setError] = useState("");
  const [openHost, setOpenHost] = useState<number | null>(null);
  const [filter, setFilter] = useState<"all" | "scheduled">("all");

  const load = useCallback(async () => {
    try {
      const [result, opened] = await Promise.all([
        client.listRuns(),
        openRunId ? client.getRun(openRunId).catch(() => null) : null,
      ]);
      setRuns(result.runs ?? []);
      setDetail(opened);
      setError("");
    } catch (err) {
      setError(apiErrorMessage(err, t("loadFailed")));
    }
  }, [client, openRunId, t]);

  const running = runs?.some((run) => run.state === "running") ?? false;
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!running) return;
    return runVisibleInterval(() => void load(), POLL_MS);
  }, [running, load]);

  const stateLabel = (run: SnippetRun) => {
    if (run.state !== "done") return t(`runs.state.${run.state}`);
    if (run.error) return t("runs.hostState.failed");
    const failed = run.hosts.filter((h) => h.state === "failed").length;
    return failed > 0
      ? t("runs.failedOn", { failed, total: run.hosts.length })
      : t("runs.state.done");
  };

  const open =
    (detail?.id === openRunId
      ? detail
      : runs?.find((run) => run.id === openRunId)) ?? null;

  if (open) {
    const hostColumns: TableColumn<HostRun>[] = [
      {
        id: "host",
        header: t("runs.hostColumn"),
        cell: (h) => h.hostName,
        sortValue: (h) => h.hostName,
        width: 180,
      },
      {
        id: "state",
        header: t("runs.result"),
        cell: (h) => (
          <StatusBadge tone={HOST_TONE[h.state]}>
            {t(`runs.hostState.${h.state}`)}
          </StatusBadge>
        ),
        sortValue: (h) => h.state,
        width: 110,
      },
      {
        id: "exit",
        header: t("runs.exitCode"),
        cell: (h) => (h.exitCode === null ? "" : String(h.exitCode)),
        mono: true,
        width: 80,
      },
      {
        id: "time",
        header: t("runs.time"),
        cell: (h) => seconds(h.durationMs),
        mono: true,
        dim: true,
        width: 80,
      },
      {
        id: "output",
        header: t("runs.output"),
        cell: (h) => (h.error ?? h.output).split("\n").find(Boolean) ?? "",
        mono: true,
        dim: true,
      },
    ];
    const shown = open.hosts.find((h) => h.hostId === openHost) ?? null;
    return (
      <SubPage
        onBack={() => onOpenRun(null)}
        backLabel={t("runs.back")}
        title={open.snippetName}
        status={formatDateTime(open.startedAt)}
        actions={
          <StatusBadge tone={runTone(open)}>{stateLabel(open)}</StatusBadge>
        }
        scroll={false}
      >
        <div className="flex min-h-0 flex-1 flex-col">
          {open.error && <ErrorLine className="p-3">{open.error}</ErrorLine>}
          <Table
            label={t("runs.hostsLabel")}
            columns={hostColumns}
            rows={open.hosts}
            rowKey={(h) => String(h.hostId)}
            onRowOpen={(h) =>
              setOpenHost(h.hostId === openHost ? null : h.hostId)
            }
            openOnClick
          />
        </div>
        {shown && (
          <Pane edge="top" className="flex max-h-dialog min-h-0 flex-col">
            <ActionRow>
              <span className="min-w-0 truncate text-normal text-fg">
                {t("runs.outputOf", { host: shown.hostName })}
              </span>
            </ActionRow>
            <pre
              tabIndex={0}
              translate="no"
              className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-all px-3 pb-3 font-mono text-small text-fg"
            >
              {[shown.output, shown.error].filter(Boolean).join("\n") ||
                t("runs.noOutput")}
            </pre>
          </Pane>
        )}
      </SubPage>
    );
  }

  const columns: TableColumn<SnippetRun>[] = [
    {
      id: "started",
      header: t("runs.started"),
      cell: (run) => formatDateTime(run.startedAt),
      sortValue: (run) => run.startedAt,
      width: 180,
    },
    {
      id: "snippet",
      header: t("runs.snippet"),
      cell: (run) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">{run.snippetName}</span>
          {run.scheduleId !== undefined && (
            <ListBadge>{ts("scheduled")}</ListBadge>
          )}
        </span>
      ),
      sortValue: (run) => run.snippetName,
      width: 200,
    },
    {
      id: "hosts",
      header: t("runs.hosts"),
      cell: (run) => String(run.hosts.length),
      sortValue: (run) => run.hosts.length,
      align: "end",
      width: 80,
    },
    {
      id: "state",
      header: t("runs.result"),
      cell: (run) => (
        <StatusBadge tone={runTone(run)}>{stateLabel(run)}</StatusBadge>
      ),
    },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ActionRow
        end={
          <ButtonGroup
            label={ts("filter")}
            value={filter}
            onChange={(next) => setFilter(next as "all" | "scheduled")}
            items={[
              { value: "all", label: ts("all") },
              { value: "scheduled", label: ts("scheduled") },
            ]}
          />
        }
      >
        {nav}
      </ActionRow>
      <Pane edge="top" className="flex min-h-0 flex-1 flex-col">
        {error && <ErrorLine className="p-3">{error}</ErrorLine>}
        {!runs ? (
          <LoadingState label={t("loading")} />
        ) : (
          <Table
            label={t("runs.title")}
            columns={columns}
            rows={
              filter === "all"
                ? runs
                : runs.filter((run) => run.scheduleId !== undefined)
            }
            rowKey={(run) => run.id}
            onRowOpen={(run) => onOpenRun(run.id)}
            openOnClick
            state={
              <EmptyState
                icon={HistoryIcon}
                title={t("runs.empty")}
                hint={t("runs.emptyHint")}
              />
            }
          />
        )}
      </Pane>
    </div>
  );
}
