import { IconButton } from "@/components/button";
import {
  GlobeIcon,
  LinkExternalIcon,
  PencilIcon,
  PlayIcon,
  SquareIcon,
  TrashIcon,
  ZapIcon,
} from "@/components/icons";
import type { RowAction } from "@/components/row-actions";
import { StatusBadge } from "@/components/status";
import type { TableColumn } from "@/components/table";
import type { useTranslation } from "@/app-api";
import { getTunnelMode } from "./c2s-tunnel-config-utils";
import {
  canChangeTunnel,
  isActive,
  placeText,
  STATE_TEXT_KEYS,
  STATE_TONES,
  tunnelSentence,
  tunnelTitle,
  type TunnelRow,
} from "./tunnel-model";
import type { TunnelRows } from "./use-tunnel-rows";
import type { WebWays } from "./use-web-ways";

type Translate = ReturnType<typeof useTranslation>["t"];

const KIND_KEYS = {
  local: "screen.kindLocal",
  remote: "screen.kindRemote",
  dynamic: "screen.kindSocks",
} as const;

interface ColumnOptions {
  t: Translate;
  list: TunnelRows;
  webWays: (row: TunnelRow) => WebWays;
}

/** The two ends of a tunnel. */
function endColumns({ t, list }: ColumnOptions): TableColumn<TunnelRow>[] {
  return [
    {
      id: "from",
      header: t("screen.colFrom"),
      width: 260,
      cell: (row) => {
        const ends = list.endsOf(row);
        return (
          <span className="truncate">
            <span className="font-mono">{ends.from}</span>{" "}
            <span className="text-fg-dim">{placeText(ends.fromPlace, t)}</span>
          </span>
        );
      },
    },
    {
      id: "to",
      header: t("screen.colTo"),
      width: 260,
      cell: (row) => {
        const ends = list.endsOf(row);
        if (ends.kind === "socks")
          return (
            <span className="truncate text-fg-dim">
              {t("screen.socksThrough", { through: ends.through })}
            </span>
          );
        return (
          <span className="truncate">
            <span className="font-mono">{ends.to}</span>{" "}
            <span className="text-fg-dim">
              {ends.through
                ? t("screen.through", { through: ends.through })
                : placeText(ends.toPlace ?? "", t)}
            </span>
          </span>
        );
      },
    },
  ];
}

function stateColumn({ t, list }: ColumnOptions): TableColumn<TunnelRow> {
  return {
    id: "state",
    header: t("screen.colState"),
    width: 120,
    sortValue: (row) => list.statusOf(row),
    cell: (row) => {
      const state = list.statusOf(row);
      const busy = list.busyOf(row);
      const busyKey =
        list.doing(row) === "start" ? "tunnels.starting" : "tunnels.stopping";
      return (
        <span title={list.reasonOf(row)}>
          <StatusBadge tone={busy ? "info" : STATE_TONES[state]}>
            {t(busy ? busyKey : STATE_TEXT_KEYS[state])}
          </StatusBadge>
        </span>
      );
    },
  };
}

function buttonColumn({
  t,
  list,
  webWays,
}: ColumnOptions): TableColumn<TunnelRow> {
  return {
    id: "actions",
    header: "",
    // Room for two touch sized buttons and the cell padding.
    width: 112,
    minWidth: 112,
    cell: (row) => {
      const active = isActive(list.statusOf(row));
      const web = webWays(row);
      const open = web.direct ?? web.through;
      return (
        <span className="flex items-center justify-end">
          {open && (
            <IconButton
              label={t(
                web.direct ? "screen.openBrowser" : "screen.openThrough",
              )}
              onClick={(event) => {
                event.stopPropagation();
                open();
              }}
            >
              {web.direct ? <LinkExternalIcon /> : <GlobeIcon />}
            </IconButton>
          )}
          {canChangeTunnel(row) && (
            <IconButton
              label={active ? t("tunnels.stop") : t("tunnels.start")}
              disabled={list.busyOf(row)}
              busy={list.busyOf(row)}
              onClick={(event) => {
                event.stopPropagation();
                list.toggle(row);
              }}
            >
              {active ? <SquareIcon /> : <PlayIcon />}
            </IconButton>
          )}
        </span>
      );
    },
  };
}

export function tunnelColumns(
  options: ColumnOptions & { isMobile: boolean; clientAvailable: boolean },
): TableColumn<TunnelRow>[] {
  const { t, list, isMobile, clientAvailable } = options;
  const columns: TableColumn<TunnelRow>[] = [
    {
      id: "name",
      header: t("screen.colName"),
      width: isMobile ? 140 : 200,
      sortValue: (row) => tunnelTitle(row.tunnel, list.endsOf(row)),
      cell: (row) => {
        const ends = list.endsOf(row);
        return (
          <span className="truncate" title={tunnelSentence(ends, t)}>
            {tunnelTitle(row.tunnel, ends)}
          </span>
        );
      },
    },
    {
      id: "kind",
      header: t("screen.colKind"),
      width: 90,
      sortValue: (row) => getTunnelMode(row.tunnel),
      cell: (row) => t(KIND_KEYS[getTunnelMode(row.tunnel)]),
    },
    ...endColumns(options),
    ...(clientAvailable
      ? [
          {
            id: "place",
            header: t("screen.colPlace"),
            width: 130,
            sortValue: (row: TunnelRow) => row.place,
            cell: (row: TunnelRow) =>
              t(
                row.place === "client"
                  ? "screen.placeClient"
                  : "screen.placeServer",
              ),
          },
        ]
      : []),
    stateColumn(options),
    {
      id: "boot",
      header: t("screen.colBoot"),
      width: 110,
      sortValue: (row) => (row.tunnel.autoStart ? 1 : 0),
      cell: (row) => (row.tunnel.autoStart ? t("screen.bootYes") : ""),
    },
    buttonColumn(options),
  ];
  return isMobile
    ? columns.filter((column) =>
        ["name", "state", "actions"].includes(column.id),
      )
    : columns;
}

/** The menu of one row. */
export function tunnelRowActions(
  { t, list, webWays }: ColumnOptions,
  row: TunnelRow,
  on: { edit: () => void; test: () => void; remove: () => void },
): RowAction[] {
  const active = isActive(list.statusOf(row));
  const web = webWays(row);
  const actions: RowAction[] = [];
  if (web.direct) {
    actions.push({
      id: "open",
      label: t("screen.openBrowser"),
      icon: <LinkExternalIcon />,
      onSelect: web.direct,
    });
  }
  if (web.through) {
    actions.push({
      id: "openThrough",
      label: t("screen.openThrough"),
      icon: <GlobeIcon />,
      onSelect: web.through,
    });
  }
  if (!canChangeTunnel(row)) return actions;
  actions.push(
    {
      id: active ? "stop" : "start",
      label: active ? t("tunnels.stop") : t("tunnels.start"),
      icon: active ? <SquareIcon /> : <PlayIcon />,
      disabled: list.busyOf(row),
      onSelect: () => list.toggle(row),
    },
    {
      id: "edit",
      label: t("tunnels.edit"),
      icon: <PencilIcon />,
      onSelect: on.edit,
    },
  );
  if (row.place === "client") {
    actions.push({
      id: "test",
      label: t("tunnels.test"),
      icon: <ZapIcon />,
      disabled: list.busyOf(row),
      onSelect: on.test,
    });
  }
  actions.push({
    id: "delete",
    label: t("common.delete"),
    icon: <TrashIcon />,
    danger: true,
    separator: true,
    onSelect: on.remove,
  });
  return actions;
}
