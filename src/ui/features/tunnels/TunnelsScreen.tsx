import { saveLocal } from "@/lib/local-storage";
import { useCallback, useEffect, useState } from "react";
import {
  logActivity,
  useExtensions,
  useHosts,
  useTabs,
  useToast,
  useTranslation,
  type PluginHostRecord,
} from "@/app-api";
import { IconButton, AddButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import {
  ArrowSwitchIcon,
  GlobeIcon,
  LinkExternalIcon,
  PencilIcon,
  PlayIcon,
  SquareIcon,
  TrashIcon,
  ZapIcon,
} from "@/components/icons";
import { TableLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import { ToolbarSelect } from "@/components/panel-layout";
import { RowMenuButton, type RowAction } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { StatusBadge } from "@/components/status";
import { useConfirm } from "@/components/surface/surface-hooks";
import { Table, type TableColumn } from "@/components/table";
import { ViewTabs } from "@/components/view-tabs";
import { useIsMobile } from "@/hooks/use-mobile";
import { Pane } from "@/components/pane";
import type { TunnelConnection } from "../../../types/tunnels/types";
import { useTunnelActions } from "./use-tunnel-actions";
import { getTunnelMode } from "./c2s-tunnel-config-utils";
import { docsUrl } from "@/lib/docs";
import { isElectron } from "@/lib/electron";
import { shareAllows } from "@/hosts/editor/host-permissions";
import { directWebUrl, webListener, type WebScheme } from "./web-open";
import { useWebSchemes } from "./use-web-schemes";
import { GatewayNotice } from "./GatewayNotice";
import { useGatewayNotice } from "./use-gateway-notice";
import { hostTunnelsEnabled } from "./host-tunnels";
import { useSavedTunnels } from "./saved-tunnels";
import { TunnelEditor } from "./TunnelEditor";
import type { TunnelDraft } from "./tunnel-draft";
import {
  clientRows,
  isActive,
  placeText,
  serverRows,
  STATE_TEXT_KEYS,
  STATE_TONES,
  tunnelEnds,
  tunnelSentence,
  tunnelState,
  tunnelTitle,
  type TunnelPlace,
  canChangeTunnel,
  type TunnelRow,
} from "./tunnel-model";
import { TunnelSetsView } from "./TunnelSetsView";
import { onTunnelViewRequest, tunnelViews } from "./tunnel-views";
import { useClientTunnels } from "./use-client-tunnels";
import { X11AppsView } from "./X11AppsView";

const STORAGE_KEY = "tunnels.view";
const MAIN_VIEW = "tunnels";
const ALL = "all";

type StateFilter = "all" | "running" | "stopped";

/** What the Web pages feature offers for a port that can't be reached. */
type OpenWeb = (
  host: PluginHostRecord,
  page: { name: string; label: string; scheme: WebScheme; port: number },
  shell: ReturnType<typeof useTabs>,
) => void;

type Overlay =
  { kind: "edit"; row: TunnelRow | null } | { kind: "x11" } | { kind: "sets" };

function storedView(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) || MAIN_VIEW;
  } catch {
    return MAIN_VIEW;
  }
}

const KIND_KEYS = {
  local: "screen.kindLocal",
  remote: "screen.kindRemote",
  dynamic: "screen.kindSocks",
} as const;

/** Where a new tunnel starts out: the host the list is filtered to, or the only one. */
function newTunnelStart(
  serverHosts: PluginHostRecord[],
  clientHosts: PluginHostRecord[],
  hostFilter: string,
): { place: TunnelPlace; hostId: string } {
  const place =
    serverHosts.length > 0 || clientHosts.length === 0 ? "server" : "client";
  const host =
    (place === "server" ? serverHosts : clientHosts).find(
      (candidate) => String(candidate.id) === hostFilter,
    ) ?? (serverHosts.length === 1 ? serverHosts[0] : null);
  return { place, hostId: host ? String(host.id) : "none" };
}

/**
 * Every tunnel over every host in one table, with the desktop app's own
 * tunnels in the same table. Other tunnel providers add views beside it.
 */
export function TunnelsScreen({
  host: given,
  requestedView,
}: {
  host?: PluginHostRecord | null;
  requestedView?: string;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const confirm = useConfirm();
  const isMobile = useIsMobile();
  const { hosts } = useHosts();
  const saved = useSavedTunnels();
  const client = useClientTunnels();
  const extensions = tunnelViews(useExtensions("tunnels.views"));
  const [view, setView] = useState(() => requestedView ?? storedView());
  const { statuses, pending, run: runServer } = useTunnelActions();
  const [clientActions, setClientActions] = useState<
    Record<string, "start" | "stop" | "cancel">
  >({});
  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState<StateFilter>(ALL);
  const [hostFilter, setHostFilter] = useState(given ? String(given.id) : ALL);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const notice = useGatewayNotice();
  const shellTabs = useTabs();
  const openWeb = useExtensions("tunnels.openWeb")[0] as unknown as
    { open: OpenWeb } | undefined;

  const hostId = given?.id;
  const hostName = given ? given.name || given.ip : "";
  useEffect(() => {
    if (typeof hostId !== "number") return;
    logActivity("tunnel", hostId, hostName).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- logs once per host
  }, [hostId]);

  useEffect(() => {
    if (given) setHostFilter(String(given.id));
  }, [given]);

  const changeView = useCallback((next: string) => {
    setView(next);
    saveLocal(STORAGE_KEY, next);
  }, []);
  useEffect(() => {
    if (requestedView) setView(requestedView);
  }, [requestedView]);
  useEffect(
    () =>
      onTunnelViewRequest((request) => {
        if (
          request.viewId === requestedView &&
          String(request.hostId ?? "") === String(given?.id ?? "")
        )
          changeView(request.viewId);
      }),
    [given?.id, requestedView, changeView],
  );

  const serverHosts = hosts.filter(
    (host) => host.enableSsh !== false && hostTunnelsEnabled(host),
  );
  const editableHosts = serverHosts.filter((host) => shareAllows(host, "edit"));
  const clientHosts = hosts.filter(
    (host) => ((host.connectionType as string | undefined) || "ssh") === "ssh",
  );
  const rows: TunnelRow[] = [
    ...serverRows(serverHosts, saved.byHost),
    ...clientRows(client.tunnels, hosts),
  ];
  const statusOf = (row: TunnelRow) =>
    tunnelState(
      row.place === "client" ? client.statuses[row.key] : statuses[row.key],
    );
  const busyOf = (row: TunnelRow) =>
    row.place === "client"
      ? !!client.busy[row.key] || !!clientActions[row.key]
      : !!pending[row.key];
  const endsOf = (row: TunnelRow) => tunnelEnds(row, hosts);

  const listeners = new Map(
    rows
      .filter((row) => statusOf(row) === "CONNECTED")
      .flatMap((row) => {
        const listener = webListener(row, hosts);
        return listener ? [[row.key, listener] as const] : [];
      }),
  );
  const schemes = useWebSchemes(rows.filter((row) => listeners.has(row.key)));
  // A desktop app is the server its server tunnels run on.
  const serverName = isElectron() ? "localhost" : window.location.hostname;

  /** How to open a tunnel's web page: straight, and through Termix. */
  const webWays = (row: TunnelRow) => {
    const listener = listeners.get(row.key);
    const scheme = schemes[row.key];
    if (!listener || !scheme) return { direct: null, through: null };
    const url = directWebUrl(listener, scheme, serverName);
    const { host } = listener;
    return {
      direct: url
        ? () => window.open(url, "_blank", "noopener,noreferrer")
        : null,
      through:
        openWeb && host && row.place === "server"
          ? () =>
              openWeb.open(
                host,
                {
                  name: row.key,
                  label: tunnelTitle(row.tunnel, endsOf(row)),
                  scheme,
                  port: listener.port,
                },
                shellTabs,
              )
          : null,
    };
  };

  const needle = search.trim().toLowerCase();
  const shown = rows.filter((row) => {
    if (hostFilter !== ALL && String(row.hostId) !== hostFilter) return false;
    const active = isActive(statusOf(row));
    if (stateFilter === "running" && !active) return false;
    if (stateFilter === "stopped" && active) return false;
    if (!needle) return true;
    const ends = endsOf(row);
    return [
      tunnelTitle(row.tunnel, ends),
      ends.from,
      ends.to ?? "",
      row.host?.name ?? "",
      row.tunnel.endpointHost ?? "",
    ].some((value) => value.toLowerCase().includes(needle));
  });

  const run = async (row: TunnelRow, action: "start" | "stop" | "cancel") => {
    if (row.place === "client") {
      setClientActions((prev) => ({ ...prev, [row.key]: action }));
      try {
        await (action === "start"
          ? client.start(row.index)
          : client.stop(row.index));
      } finally {
        setClientActions((prev) => {
          const next = { ...prev };
          delete next[row.key];
          return next;
        });
      }
    } else {
      await runServer(row, action);
    }
  };

  const toggle = (row: TunnelRow) => {
    const state = statusOf(row);
    if (state === "CONNECTED") void run(row, "stop");
    else if (state === "CONNECTING" || state === "WAITING")
      void run(row, row.place === "client" ? "stop" : "cancel");
    else void run(row, "start");
  };

  const listOf = (id: number | null) => saved.byHost.get(Number(id)) ?? [];

  const save = async (
    draft: TunnelDraft,
    tunnel: TunnelConnection,
    host: PluginHostRecord,
  ) => {
    const row = overlay?.kind === "edit" ? overlay.row : null;
    if (draft.place === "client") {
      const next = [...client.tunnels];
      if (row) next[row.index] = tunnel as (typeof next)[number];
      else next.push(tunnel as (typeof next)[number]);
      await client.save(next);
      return;
    }
    const target = Number(host.id);
    if (row && row.hostId !== target) {
      await saved.save(
        Number(row.hostId),
        listOf(row.hostId).filter((_, i) => i !== row.index),
      );
      await saved.save(target, [...listOf(target), tunnel]);
    } else if (row) {
      await saved.save(
        target,
        listOf(target).map((item, i) => (i === row.index ? tunnel : item)),
      );
    } else {
      await saved.save(target, [...listOf(target), tunnel]);
    }
  };

  const remove = async (row: TunnelRow) => {
    if (row.place === "client")
      await client.save(client.tunnels.filter((_, i) => i !== row.index));
    else
      await saved.save(
        Number(row.hostId),
        listOf(row.hostId).filter((_, i) => i !== row.index),
      );
  };

  const askRemove = async (row: TunnelRow) => {
    const ok = await confirm({
      title: t("tunnels.deleteTitle"),
      description: t("tunnels.deleteHint"),
      confirmLabel: t("common.delete"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await remove(row);
    } catch {
      toast.error(t("tunnels.saveFailed"));
    }
  };

  const actionsFor = (row: TunnelRow): RowAction[] => {
    const state = statusOf(row);
    const active = isActive(state);
    const web = webWays(row);
    return [
      ...(web.direct
        ? [
            {
              id: "open",
              label: t("screen.openBrowser"),
              icon: <LinkExternalIcon />,
              onSelect: web.direct,
            },
          ]
        : []),
      ...(web.through
        ? [
            {
              id: "openThrough",
              label: t("screen.openThrough"),
              icon: <GlobeIcon />,
              onSelect: web.through,
            },
          ]
        : []),
      ...(canChangeTunnel(row) ? changesFor(row, active) : []),
    ];
  };

  const changesFor = (row: TunnelRow, active: boolean): RowAction[] => [
    {
      id: active ? "stop" : "start",
      label: active ? t("tunnels.stop") : t("tunnels.start"),
      icon: active ? <SquareIcon /> : <PlayIcon />,
      disabled: busyOf(row),
      onSelect: () => toggle(row),
    },
    {
      id: "edit",
      label: t("tunnels.edit"),
      icon: <PencilIcon />,
      onSelect: () => setOverlay({ kind: "edit", row }),
    },
    ...(row.place === "client"
      ? [
          {
            id: "test",
            label: t("tunnels.test"),
            icon: <ZapIcon />,
            disabled: busyOf(row),
            onSelect: () => void client.test(row.index),
          },
        ]
      : []),
    {
      id: "delete",
      label: t("common.delete"),
      icon: <TrashIcon />,
      danger: true,
      separator: true,
      onSelect: () => void askRemove(row),
    },
  ];

  const columns: TableColumn<TunnelRow>[] = [
    {
      id: "name",
      header: t("screen.colName"),
      width: isMobile ? 140 : 200,
      sortValue: (row) => tunnelTitle(row.tunnel, endsOf(row)),
      cell: (row) => {
        const ends = endsOf(row);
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
    {
      id: "from",
      header: t("screen.colFrom"),
      width: 260,
      cell: (row) => {
        const ends = endsOf(row);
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
        const ends = endsOf(row);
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
    ...(client.available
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
    {
      id: "state",
      header: t("screen.colState"),
      width: 120,
      sortValue: (row) => statusOf(row),
      cell: (row) => {
        const state = statusOf(row);
        const reason =
          row.place === "client"
            ? client.statuses[row.key]?.reason
            : statuses[row.key]?.reason;
        return (
          <span title={reason}>
            <StatusBadge tone={busyOf(row) ? "info" : STATE_TONES[state]}>
              {busyOf(row)
                ? t(
                    (row.place === "client"
                      ? clientActions[row.key]
                      : pending[row.key]) === "start"
                      ? "tunnels.starting"
                      : "tunnels.stopping",
                  )
                : t(STATE_TEXT_KEYS[state])}
            </StatusBadge>
          </span>
        );
      },
    },
    {
      id: "boot",
      header: t("screen.colBoot"),
      width: 110,
      sortValue: (row) => (row.tunnel.autoStart ? 1 : 0),
      cell: (row) => (row.tunnel.autoStart ? t("screen.bootYes") : ""),
    },
    {
      id: "actions",
      header: "",
      // Room for two touch sized buttons and the cell padding.
      width: 112,
      minWidth: 112,
      cell: (row) => {
        const active = isActive(statusOf(row));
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
                disabled={busyOf(row)}
                busy={busyOf(row)}
                onClick={(event) => {
                  event.stopPropagation();
                  toggle(row);
                }}
              >
                {active ? <SquareIcon /> : <PlayIcon />}
              </IconButton>
            )}
          </span>
        );
      },
    },
  ];

  const visibleColumns = isMobile
    ? columns.filter((column) =>
        ["name", "state", "actions"].includes(column.id),
      )
    : columns;

  const canAdd = editableHosts.length > 0 || client.available;
  const menu: RowAction[] = [
    {
      id: "x11",
      label: t("x11.title"),
      onSelect: () => setOverlay({ kind: "x11" }),
    },
    ...(client.available
      ? [
          {
            id: "sets",
            label: t("screen.savedSets"),
            onSelect: () => setOverlay({ kind: "sets" }),
          },
        ]
      : []),
    {
      id: "docs",
      label: t("hosts.docsLink"),
      separator: true,
      onSelect: () =>
        window.open(docsUrl("tunnelsGuide"), "_blank", "noreferrer"),
    },
  ];

  const extension = extensions.find((entry) => entry.id === view);
  const activeView = extension ? extension.id : MAIN_VIEW;
  const tabs =
    extensions.length > 0 ? (
      <ViewTabs
        label={t("nav.tunnels")}
        value={activeView}
        onChange={changeView}
        tabs={[
          { id: MAIN_VIEW, label: t("screen.title") },
          ...extensions.map((entry) => ({ id: entry.id, label: entry.title })),
        ]}
      />
    ) : null;

  if (extension) {
    const View = extension.components.view;
    return (
      <TableLayout actions={tabs}>
        <div className="min-h-0 flex-1 overflow-hidden">
          <View host={given ?? null} />
        </div>
      </TableLayout>
    );
  }

  const start = newTunnelStart(
    editableHosts,
    client.available ? clientHosts : [],
    hostFilter,
  );

  let state: React.ReactNode = null;
  if (!saved.loaded || !client.loaded)
    state = <LoadingState label={t("common.loading")} />;
  else if (rows.length === 0)
    state = (
      <EmptyState
        icon={ArrowSwitchIcon}
        // Hints hide at the default verbosity, but a disabled Add needs its reason.
        title={t(canAdd ? "screen.empty" : "screen.noHosts")}
        hint={canAdd ? t("screen.emptyHint") : undefined}
      />
    );
  else
    state = <EmptyState icon={ArrowSwitchIcon} title={t("screen.noMatches")} />;

  return (
    <TableLayout
      actions={
        <>
          <AddButton
            variant="primary"
            disabled={!canAdd}
            onClick={() => setOverlay({ kind: "edit", row: null })}
            label={t("screen.addTunnel")}
            compact={isMobile}
          />
          {tabs}
        </>
      }
      end={
        <>
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder={t("screen.search")}
          />
          {!isMobile && (
            <>
              <ToolbarSelect<StateFilter>
                label={t("screen.colState")}
                value={stateFilter}
                onChange={setStateFilter}
                options={[
                  { value: ALL, label: t("screen.stateAll") },
                  { value: "running", label: t("screen.stateRunning") },
                  { value: "stopped", label: t("screen.stateStopped") },
                ]}
              />
              <ToolbarSelect
                label={t("screen.allHosts")}
                value={hostFilter}
                onChange={setHostFilter}
                options={[
                  { value: ALL, label: t("screen.allHosts") },
                  ...hosts
                    .filter(
                      (host) =>
                        String(host.id) === hostFilter ||
                        rows.some(
                          (row) => String(row.hostId) === String(host.id),
                        ),
                    )
                    .map((host) => ({
                      value: String(host.id),
                      label: host.name || host.ip,
                    })),
                ]}
              />
            </>
          )}
          <RowMenuButton actions={menu} label={t("screen.more")} />
        </>
      }
    >
      {notice.show && <GatewayNotice onDismiss={notice.dismiss} />}
      <Pane
        edge={notice.show ? "top" : "none"}
        className="flex min-h-0 flex-1 flex-col"
      >
        <Table
          columns={visibleColumns}
          rows={shown}
          rowKey={(row) => row.key}
          label={t("screen.title")}
          openOnClick={isMobile}
          onRowOpen={(row) => {
            if (canChangeTunnel(row)) setOverlay({ kind: "edit", row });
          }}
          rowActions={actionsFor}
          state={state}
        />
      </Pane>
      {overlay?.kind === "edit" && (
        <TunnelEditor
          row={overlay.row}
          start={start}
          clientAvailable={client.available}
          serverHosts={editableHosts}
          clientHosts={clientHosts}
          allHosts={hosts}
          onSave={save}
          onDelete={remove}
          onTest={
            overlay.row?.place === "client"
              ? (row) => void client.test(row.index)
              : undefined
          }
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.kind === "x11" && (
        <X11AppsView
          hostId={hostFilter !== ALL ? hostFilter : null}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.kind === "sets" && (
        <TunnelSetsView client={client} onClose={() => setOverlay(null)} />
      )}
    </TableLayout>
  );
}
