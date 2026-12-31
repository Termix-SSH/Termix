import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { ErrorLine } from "@/components/form-row";
import { SyncIcon } from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane } from "@/components/pane";
import { StatusBadge } from "@/components/status";
import type { StatusTone } from "@/components/status-tone";
import { InlineView } from "@/components/surface/surface-scope";
import { Table, type TableColumn } from "@/components/table";
import { apiErrorMessage } from "@/lib/error-message";
import { formatDateTime } from "@/lib/format";
import { runVisibleInterval } from "@/lib/visible-interval";
import type {
  UpkeepAction,
  UpkeepHostRun,
  UpkeepHostState,
  UpkeepRun,
} from "../../../../types/host-metrics/upkeep.js";
import { problemText } from "./problem-text";
import type { UpkeepApi } from "./upkeep-api";

const POLL_MS = 2000;

const TONE: Record<UpkeepHostState, StatusTone> = {
  waiting: "idle",
  running: "info",
  reconnecting: "warn",
  ok: "ok",
  failed: "bad",
  skipped: "idle",
};

function seconds(ms: number | null): string {
  if (ms === null) return "";
  const total = Math.round(ms / 1000);
  return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m ${total % 60}s`;
}

/** Stays at the end while new text comes in, unless you scrolled up. */
function Output({ text, label }: { text: string; label: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    const box = ref.current;
    if (box && atEnd.current) box.scrollTop = box.scrollHeight;
  }, [text]);
  return (
    <pre
      ref={ref}
      tabIndex={0}
      dir="ltr"
      translate="no"
      aria-label={label}
      onScroll={({ currentTarget: box }) => {
        atEnd.current =
          box.scrollHeight - box.scrollTop - box.clientHeight < 24;
      }}
      className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-all px-3 py-2 font-mono text-small text-fg"
    >
      {text}
    </pre>
  );
}

/** How a run goes on each host, with what the update printed. */
export function RunView({
  api,
  runId,
  onAgain,
  onClose,
}: {
  api: UpkeepApi;
  runId: string;
  /** Asks the same thing, or a restart, for some of the hosts. */
  onAgain: (action: UpkeepAction, hostIds: number[]) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [run, setRun] = useState<UpkeepRun | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setRun(await api.getRun(runId));
      setError("");
    } catch (err) {
      const gone =
        (err as { response?: { status?: number } })?.response?.status === 404;
      setError(
        gone
          ? t("upkeep.run.gone")
          : apiErrorMessage(err, t("upkeep.run.loadFailed")),
      );
    }
  }, [api, runId, t]);

  const over = !!run && run.state !== "running";
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (over) return;
    return runVisibleInterval(() => void load(), POLL_MS);
  }, [over, load]);

  const columns: TableColumn<UpkeepHostRun>[] = [
    {
      id: "host",
      header: t("upkeep.host"),
      cell: (h) => h.hostName,
      sortValue: (h) => h.hostName,
      width: 200,
    },
    {
      id: "state",
      header: t("upkeep.run.result"),
      cell: (h) => (
        <StatusBadge tone={TONE[h.state]}>
          {t(`upkeep.run.state.${h.state}`)}
        </StatusBadge>
      ),
      sortValue: (h) => h.state,
      width: 130,
    },
    {
      id: "time",
      header: t("upkeep.run.time"),
      cell: (h) => seconds(h.durationMs),
      sortValue: (h) => h.durationMs,
      mono: true,
      dim: true,
      width: 90,
    },
    {
      id: "note",
      header: t("upkeep.note"),
      cell: (h) =>
        [
          problemText(t, h),
          h.warning,
          h.rebootNeeded && run?.action === "updates"
            ? t("hostsPage.restartNeeded")
            : null,
        ]
          .filter(Boolean)
          .join(" | "),
      dim: true,
    },
  ];

  const hosts = run?.hosts ?? [];
  const failed = hosts.filter((h) => h.state === "failed" || h.problem);
  const wantRestart =
    run?.action === "updates" ? hosts.filter((h) => h.rebootNeeded) : [];
  const shown =
    hosts.length === 1 ? hosts[0] : hosts.find((h) => h.hostId === picked);

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      title={run ? t(`upkeep.run.title.${run.action}`) : t("common.loading")}
      icon={<SyncIcon className="size-icon" />}
      status={run ? formatDateTime(run.startedAt) : undefined}
      actions={
        over && (
          <>
            {failed.length > 0 && (
              <Button
                onClick={() =>
                  onAgain(
                    run.action,
                    failed.map((h) => h.hostId),
                  )
                }
              >
                {t("upkeep.run.again")}
              </Button>
            )}
            {wantRestart.length > 0 && (
              <Button
                variant="primary"
                onClick={() =>
                  onAgain(
                    "restart",
                    wantRestart.map((h) => h.hostId),
                  )
                }
              >
                {t("upkeep.power.restart.confirm", {
                  count: wantRestart.length,
                })}
              </Button>
            )}
          </>
        )
      }
      scroll={false}
      bare
    >
      {error && <ErrorLine className="p-3">{error}</ErrorLine>}
      {!run ? (
        !error && <LoadingState />
      ) : (
        <>
          <div
            className={
              hosts.length === 1
                ? "flex shrink-0 flex-col"
                : "flex min-h-0 flex-1 flex-col"
            }
          >
            <Table
              label={t(`upkeep.run.title.${run.action}`)}
              columns={columns}
              rows={hosts}
              rowKey={(h) => String(h.hostId)}
              onRowOpen={
                hosts.length === 1
                  ? undefined
                  : (h) => setPicked(h.hostId === picked ? null : h.hostId)
              }
              openOnClick
            />
          </div>
          {shown && run.action === "updates" && (
            <Pane
              edge={hosts.length === 1 ? "none" : "top"}
              className="flex min-h-0 flex-1 flex-col"
            >
              <ActionRow>
                <span className="min-w-0 truncate">
                  {t("upkeep.run.outputOf", { host: shown.hostName })}
                </span>
              </ActionRow>
              <Output
                key={shown.hostId}
                label={t("upkeep.run.outputOf", { host: shown.hostName })}
                text={shown.output || t("upkeep.run.noOutput")}
              />
            </Pane>
          )}
        </>
      )}
    </InlineView>
  );
}
