import { useEffect, useMemo, useRef, useState } from "react";
import { usePermission, useTranslation } from "@/app-api";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { EmptyState } from "@/components/empty-state";
import {
  DeviceCameraVideoIcon,
  DownloadIcon,
  TrashIcon,
  XIcon,
} from "@/components/icons";
import { TableLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import { Pane } from "@/components/pane";
import { ToolbarSelect } from "@/components/panel-layout";
import type { RowAction } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { Table, type TableColumn, type TableSort } from "@/components/table";
import { useIsMobile } from "@/hooks/use-mobile";
import type { Recording, RecordingSort } from "@/types/session-recording/api";
import { formatFileSize } from "@/features/file-manager/file-manager-utils";
import { clock, typeName } from "./format";
import { useRecordingActions } from "./use-recording-actions";
import { useRecordings } from "./use-recordings";

const ANY = "any";
const TYPES = [
  "ssh",
  "local",
  "serial",
  "docker",
  "telnet",
  "rdp",
  "vnc",
  "ard",
  "rustdesk",
];
const DAYS = ["1", "7", "30"];
const DAY_MS = 86_400_000;
const NEWEST: TableSort = { column: "startedAt", direction: "desc" };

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
  const { t, language } = useTranslation();
  const isMobile = useIsMobile();
  const mayAudit = usePermission("audit");
  const actions = useRecordingActions();
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [protocol, setProtocol] = useState(ANY);
  const [days, setDays] = useState(ANY);
  const [mine, setMine] = useState(false);
  const [sort, setSort] = useState<TableSort>(NEWEST);
  const [selected, setSelected] = useState<Set<string>>(new Set());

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

  const rowActions = (recording: Recording): RowAction[] => [
    { id: "play", label: t("list.play"), onSelect: () => onOpen(recording) },
    {
      id: "link",
      label: t("player.copyLink"),
      onSelect: () => void actions.copyLink(recording.id),
    },
    ...actions.exportActions([recording]).map((action, index) => ({
      ...action,
      label: t("export.as", { format: action.label }),
      separator: index === 0,
    })),
    ...(actions.mayAudit
      ? [
          {
            id: "hold",
            label: t(recording.hold ? "list.holdOff" : "list.holdOn"),
            separator: true,
            onSelect: () =>
              void actions
                .setHold(recording, !recording.hold)
                .then((ok) => ok && refresh()),
          },
        ]
      : []),
    ...(actions.mayDelete
      ? [
          {
            id: "delete",
            label: t("list.delete"),
            danger: true,
            separator: true,
            onSelect: () => void remove([recording]),
          },
        ]
      : []),
  ];

  const time = useMemo(
    () =>
      new Intl.DateTimeFormat(language, {
        dateStyle: isMobile ? "short" : "medium",
        timeStyle: "short",
      }),
    [language, isMobile],
  );
  const columns: TableColumn<Recording>[] = [
    {
      id: "target",
      header: t("list.host"),
      width: isMobile ? 170 : 240,
      sortValue: (recording) => recording.target,
      title: (recording) => recording.target ?? undefined,
      cell: (recording) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate">
            {recording.target ?? t("list.noHost")}
          </span>
          {!recording.endedAt && <Badge>{t("list.live")}</Badge>}
          {recording.hold && <Badge>{t("list.onHold")}</Badge>}
        </span>
      ),
    },
    {
      id: "protocol",
      header: t("list.type"),
      width: 110,
      dim: true,
      sortValue: (recording) => recording.protocol,
      cell: (recording) => typeName(recording.protocol, t),
    },
    ...(everyone
      ? [
          {
            id: "username",
            header: t("list.person"),
            width: 160,
            dim: true,
            sortValue: (recording: Recording) => recording.username,
            cell: (recording: Recording) => recording.username ?? "",
          },
        ]
      : []),
    {
      id: "startedAt",
      header: t("list.started"),
      width: 180,
      dim: true,
      sortValue: (recording) => recording.startedAt,
      cell: (recording) => time.format(new Date(recording.startedAt)),
    },
    {
      id: "duration",
      header: t("list.length"),
      width: 100,
      dim: true,
      sortValue: (recording) => recording.duration,
      cell: (recording) =>
        recording.duration === null ? "" : clock(recording.duration * 1000),
    },
    {
      id: "sizeBytes",
      header: t("list.size"),
      width: 100,
      dim: true,
      sortValue: (recording) => recording.sizeBytes,
      cell: (recording) =>
        recording.sizeBytes === null ? "" : formatFileSize(recording.sizeBytes),
    },
  ];
  const shownColumns = isMobile
    ? columns.filter(({ id }) => id === "target" || id === "startedAt")
    : columns;

  const filtered =
    !!search || protocol !== ANY || days !== ANY || host !== null || mine;
  const state =
    status === "loading" ? (
      <LoadingState />
    ) : status === "failed" ? (
      <EmptyState
        icon={DeviceCameraVideoIcon}
        title={t("list.loadFailed")}
        action={
          <Button onClick={() => void refresh()}>{t("list.retry")}</Button>
        }
      />
    ) : (
      <EmptyState
        icon={DeviceCameraVideoIcon}
        title={t(filtered ? "list.noMatches" : "list.empty")}
        hint={filtered ? undefined : t("list.emptyHint")}
      />
    );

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
        <>
          <SearchBox
            value={text}
            onChange={setText}
            placeholder={t("list.search")}
          />
          {!isMobile && (
            <>
              <ToolbarSelect
                label={t("list.type")}
                value={protocol}
                onChange={setProtocol}
                options={[
                  { value: ANY, label: t("list.anyType") },
                  ...TYPES.map((value) => ({
                    value,
                    label: typeName(value, t),
                  })),
                ]}
              />
              {mayAudit && (
                <ToolbarSelect
                  label={t("list.person")}
                  value={mine ? "mine" : ANY}
                  onChange={(value) => setMine(value === "mine")}
                  options={[
                    { value: ANY, label: t("list.everyone") },
                    { value: "mine", label: t("list.mine") },
                  ]}
                />
              )}
            </>
          )}
          <ToolbarSelect
            label={t("list.started")}
            value={days}
            onChange={setDays}
            options={[
              { value: ANY, label: t("list.anyTime") },
              ...DAYS.map((value) => ({
                value,
                label: t("list.lastDays", { count: Number(value) }),
              })),
            ]}
          />
        </>
      }
    >
      <Table
        columns={shownColumns}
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
        state={recordings.length === 0 ? state : undefined}
      />
      {recordings.length > 0 && recordings.length < total && (
        <Pane edge="top" className="flex shrink-0 justify-center p-2">
          <Button onClick={() => void loadMore()}>{t("list.more")}</Button>
        </Pane>
      )}
    </TableLayout>
  );
}
