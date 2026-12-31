import { useEffect, useMemo, useRef, useState } from "react";
import { usePermission, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { DownloadIcon, TrashIcon, XIcon } from "@/components/icons";
import { TableLayout } from "@/components/layouts/layouts";
import { Pane } from "@/components/pane";
import { Table, type TableSort } from "@/components/table";
import { useIsMobile } from "@/hooks/use-mobile";
import type { Recording, RecordingSort } from "@/types/session-recording/api";
import { recordingColumns } from "./list-columns";
import { recordingRowActions } from "./list-row-actions";
import { RecordingsEmpty } from "./RecordingsEmpty";
import { ANY, RecordingsFilters, type Filters } from "./RecordingsFilters";
import { useRecordingActions } from "./use-recording-actions";
import { useRecordings } from "./use-recordings";

const DAY_MS = 86_400_000;
const NEWEST: TableSort = { column: "startedAt", direction: "desc" };
const NO_FILTERS: Filters = { text: "", protocol: ANY, days: ANY, mine: false };

export interface RecordedHost {
  id: number;
  name?: string | null;
}

/** Every recording the person may see, with search, filters and bulk work. */
export function RecordingsList({
  visible,
  host,
  onHostChange,
  onOpen,
}: {
  visible: boolean;
  /** Only this host's. */
  host: RecordedHost | null;
  onHostChange: (host: RecordedHost | null) => void;
  onOpen: (recording: Recording) => void;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const mayAudit = usePermission("audit");
  const actions = useRecordingActions();
  const [filters, setFilters] = useState(NO_FILTERS);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<TableSort>(NEWEST);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { text, protocol, days, mine } = filters;

  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);

  const from = useMemo(
    () =>
      days === ANY
        ? undefined
        : new Date(Date.now() - Number(days) * DAY_MS).toISOString(),
    [days],
  );
  const everyone = mayAudit && !mine;
  const { recordings, total, status, refresh, loadMore } = useRecordings({
    everyone,
    hostId: host?.id,
    protocol: protocol === ANY ? undefined : protocol,
    from,
    search: search || undefined,
    sort: sort.column as RecordingSort,
    ascending: sort.direction === "asc",
  });

  // Sessions end while this tab is in the back.
  const wasVisible = useRef(visible);
  useEffect(() => {
    if (visible && !wasVisible.current) void refresh();
    wasVisible.current = visible;
  }, [visible, refresh]);

  const chosen = recordings.filter(({ id }) => selected.has(String(id)));

  const remove = async (list: Recording[]) => {
    const gone = await actions.remove(list);
    if (gone.length === 0) return;
    setSelected(
      (current) => new Set([...current].filter((id) => !gone.includes(+id))),
    );
    await refresh();
  };

  const rowActions = (recording: Recording) =>
    recordingRowActions(recording, {
      t,
      actions,
      onOpen,
      onHeld: () => void refresh(),
      onRemove: (list) => void remove(list),
    });

  const filtered =
    !!search || protocol !== ANY || days !== ANY || host !== null || mine;

  return (
    <TableLayout
      actions={
        chosen.length > 0 ? (
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button>
                  <DownloadIcon />
                  {t("export.count", { count: chosen.length })}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {actions.exportActions(chosen).map((action) => (
                  <DropdownMenuItem
                    key={action.id}
                    onSelect={() => action.onSelect()}
                  >
                    {action.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {actions.mayDelete && (
              <Button variant="danger" onClick={() => void remove(chosen)}>
                <TrashIcon />
                {t("list.deleteCount", { count: chosen.length })}
              </Button>
            )}
          </>
        ) : host !== null ? (
          <Button
            onClick={() => onHostChange(null)}
            aria-label={t("list.allHosts")}
          >
            {host.name || recordings[0]?.target || t("list.thisHost")}
            <XIcon />
          </Button>
        ) : (
          status === "ready" &&
          !isMobile && (
            <span className="text-normal text-fg-dim">
              {t("list.count", { count: total })}
            </span>
          )
        )
      }
      end={
        <RecordingsFilters
          filters={filters}
          onChange={(change) =>
            setFilters((current) => ({ ...current, ...change }))
          }
          isMobile={isMobile}
          mayAudit={mayAudit}
        />
      }
    >
      <Table
        columns={recordingColumns(t, { isMobile, everyone })}
        rows={recordings}
        rowKey={(recording) => String(recording.id)}
        label={t("list.title")}
        openOnClick
        presorted
        sort={sort}
        onSortChange={(next) => setSort(next ?? NEWEST)}
        selected={isMobile ? undefined : selected}
        onSelectedChange={isMobile ? undefined : setSelected}
        onRowOpen={onOpen}
        rowActions={rowActions}
        state={
          recordings.length === 0 ? (
            <RecordingsEmpty
              status={status}
              filtered={filtered}
              onRetry={() => void refresh()}
            />
          ) : undefined
        }
      />
      {recordings.length > 0 && recordings.length < total && (
        <Pane edge="top" className="flex shrink-0 justify-center p-2">
          <Button onClick={() => void loadMore()}>{t("list.more")}</Button>
        </Pane>
      )}
    </TableLayout>
  );
}
