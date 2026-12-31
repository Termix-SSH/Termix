import { saveLocal } from "@/lib/local-storage";
import { useCallback, useEffect, useState } from "react";
import {
  logActivity,
  useExtensions,
  useHosts,
  useToast,
  useTranslation,
  type PluginHostRecord,
} from "@/app-api";
import { AddButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { ArrowSwitchIcon } from "@/components/icons";
import { TableLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import { RowMenuButton, type RowAction } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { useConfirm } from "@/components/surface/surface-hooks";
import { Table } from "@/components/table";
import { ViewTabs } from "@/components/view-tabs";
import { useIsMobile } from "@/hooks/use-mobile";
import { Pane } from "@/components/pane";
import type { TunnelConnection } from "../../../types/tunnels/types";
import { docsUrl } from "@/lib/docs";
import { GatewayNotice } from "./GatewayNotice";
import { useGatewayNotice } from "./use-gateway-notice";
import { useSavedTunnels } from "./saved-tunnels";
import { TunnelEditor } from "./TunnelEditor";
import type { TunnelDraft } from "./tunnel-draft";
import {
  canChangeTunnel,
  type TunnelPlace,
  type TunnelRow,
} from "./tunnel-model";
import { tunnelColumns, tunnelRowActions } from "./tunnel-columns";
import { tunnelStorage } from "./tunnel-storage";
import { TunnelFilters } from "./TunnelFilters";
import { ALL, filterRows, type StateFilter } from "./tunnel-filters";
import { useTunnelRows } from "./use-tunnel-rows";
import { useWebWays } from "./use-web-ways";
import { TunnelSetsView } from "./TunnelSetsView";
import { onTunnelViewRequest, tunnelViews } from "./tunnel-views";
import { useClientTunnels } from "./use-client-tunnels";
import { X11AppsView } from "./X11AppsView";

const STORAGE_KEY = "tunnels.view";
const MAIN_VIEW = "tunnels";

type Overlay =
  { kind: "edit"; row: TunnelRow | null } | { kind: "x11" } | { kind: "sets" };

function storedView(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) || MAIN_VIEW;
  } catch {
    return MAIN_VIEW;
  }
}

/** The picked view, kept for next time and changed when another screen asks. */
function useTunnelView(
  requestedView: string | undefined,
  hostId: string | number | undefined,
) {
  const [view, setView] = useState(() => requestedView ?? storedView());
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
          String(request.hostId ?? "") === String(hostId ?? "")
        )
          changeView(request.viewId);
      }),
    [hostId, requestedView, changeView],
  );
  return [view, changeView] as const;
}

/** Where a new tunnel starts out: the host the list is filtered to, or the only one. */
function newTunnelStart(
  serverHosts: PluginHostRecord[],
  client: { available: boolean; hosts: PluginHostRecord[] },
  hostFilter: string,
): { place: TunnelPlace; hostId: string } {
  const clientHosts = client.available ? client.hosts : [];
  const place =
    serverHosts.length > 0 || clientHosts.length === 0 ? "server" : "client";
  const host =
    (place === "server" ? serverHosts : clientHosts).find(
      (candidate) => String(candidate.id) === hostFilter,
    ) ?? (serverHosts.length === 1 ? serverHosts[0] : null);
  return { place, hostId: host ? String(host.id) : "none" };
}

/** What stands in for the table's rows while there are none to show. */
function TableState({
  loading,
  empty,
  canAdd,
}: {
  loading: boolean;
  empty: boolean;
  canAdd: boolean;
}) {
  const { t } = useTranslation();
  if (loading) return <LoadingState label={t("common.loading")} />;
  if (!empty) {
    return <EmptyState icon={ArrowSwitchIcon} title={t("screen.noMatches")} />;
  }
  return (
    <EmptyState
      icon={ArrowSwitchIcon}
      // Hints hide at the default verbosity, but a disabled Add needs its reason.
      title={t(canAdd ? "screen.empty" : "screen.noHosts")}
      hint={canAdd ? t("screen.emptyHint") : undefined}
    />
  );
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
  const [view, changeView] = useTunnelView(requestedView, given?.id);
  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState<StateFilter>(ALL);
  const [hostFilter, setHostFilter] = useState(given ? String(given.id) : ALL);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const notice = useGatewayNotice();
  const list = useTunnelRows(hosts, saved, client);
  const webWays = useWebWays(list, hosts);
  const { rows, editableHosts, clientHosts } = list;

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

  const filters = { search, state: stateFilter, host: hostFilter };
  const storage = tunnelStorage(saved, client);

  const save = (
    draft: TunnelDraft,
    tunnel: TunnelConnection,
    host: PluginHostRecord,
  ) =>
    storage.save(
      overlay?.kind === "edit" ? overlay.row : null,
      draft,
      tunnel,
      host,
    );

  const askRemove = async (row: TunnelRow) => {
    const ok = await confirm({
      title: t("tunnels.deleteTitle"),
      description: t("tunnels.deleteHint"),
      confirmLabel: t("common.delete"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await storage.remove(row);
    } catch {
      toast.error(t("tunnels.saveFailed"));
    }
  };

  const actionsFor = (row: TunnelRow) =>
    tunnelRowActions({ t, list, webWays }, row, {
      edit: () => setOverlay({ kind: "edit", row }),
      test: () => void client.test(row.index),
      remove: () => void askRemove(row),
    });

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
            <TunnelFilters
              filters={filters}
              onState={setStateFilter}
              onHost={setHostFilter}
              hosts={hosts}
              rows={rows}
            />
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
          columns={tunnelColumns({
            t,
            list,
            webWays,
            isMobile,
            clientAvailable: client.available,
          })}
          rows={filterRows(list, filters)}
          rowKey={(row) => row.key}
          label={t("screen.title")}
          openOnClick={isMobile}
          onRowOpen={(row) => {
            if (canChangeTunnel(row)) setOverlay({ kind: "edit", row });
          }}
          rowActions={actionsFor}
          state={
            <TableState
              loading={!saved.loaded || !client.loaded}
              empty={rows.length === 0}
              canAdd={canAdd}
            />
          }
        />
      </Pane>
      {overlay?.kind === "edit" && (
        <TunnelEditor
          row={overlay.row}
          start={newTunnelStart(
            editableHosts,
            { available: client.available, hosts: clientHosts },
            hostFilter,
          )}
          clientAvailable={client.available}
          serverHosts={editableHosts}
          clientHosts={clientHosts}
          allHosts={hosts}
          onSave={save}
          onDelete={storage.remove}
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
