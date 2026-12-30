import { lazyPart } from "@/lib/lazy-part";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Table } from "@/components/table";
import { SharedWithYou } from "@/features/session-sharing/SharedWithYou";
import { TableLayout } from "@/components/layouts/layouts";
import { SearchBox } from "@/components/search-box";
import { AddButton, Button } from "@/components/button";
import { DocsLink } from "@/components/docs-link";
import { HostMenu } from "@/sidebar/tree/HostItem/HostMenu";
import { duplicateHost } from "./duplicate-host";
import { ComponentSlot } from "@/shell/ActionSlot";
import { useShell } from "@/shell/controller/shell-context";
import { deleteHosts } from "@/trash/delete";
import { useConfirm } from "@/components/surface/surface-hooks.js";
import { requestManage } from "@/manage/manage-requests";
import { useIsMobile } from "@/hooks/use-mobile";
import { usePermissions } from "@/hooks/use-permissions";
import { useHostPolicy } from "@/hosts/use-host-policy";
import type { Host } from "@/types/ui-types";
import { keyOf } from "./host-columns";
import { HostsEmpty } from "./hosts-page/HostsEmpty";
import { MoreMenu } from "./hosts-page/MoreMenu";
import { SelectionMenu } from "./hosts-page/SelectionMenu";
import { useAttention } from "./hosts-page/use-attention";
import { useFieldChange } from "./hosts-page/use-field-change";
import { useHostColumns } from "./hosts-page/use-host-columns";
import { useViewSettings } from "./hosts-page/use-view-settings";
import { ViewMenu } from "./hosts-page/ViewMenu";
import {
  clearShareRequest,
  useShareRequest,
  clearScanRequest,
  useScanRequest,
  clearSourcesRequest,
  clearBulkEditRequest,
  useBulkEditRequest,
  useSourcesRequest,
} from "./page-requests";

const SmartFolderDialog = lazyPart(() =>
  import("../sidebar/SmartFolderDialog").then((m) => m.SmartFolderDialog),
);

const BulkEditView = lazyPart(() =>
  import("./bulk/BulkEditView").then((m) => m.BulkEditView),
);

const SourcesView = lazyPart(() =>
  import("./sources/SourcesView").then((m) => m.SourcesView),
);
const ScanView = lazyPart(() =>
  import("./scan/ScanView").then((m) => m.ScanView),
);
const TrashPage = lazyPart(() =>
  import("@/trash/TrashPage").then((m) => m.TrashPage),
);
const HostUpdateWatch = lazyPart(() =>
  import("./HostUpdateWatch").then((m) => m.HostUpdateWatch),
);
const HostShareModal = lazyPart(() =>
  import("@/hosts/HostShareModal").then((m) => m.HostShareModal),
);

/** The pages that take the table's place, when one was asked for. */
function useSubPage(trash: boolean, closeTrash: () => void) {
  const hosts = useShell((shell) => shell.hosts);
  const sources = useSourcesRequest();
  const bulkEdit = useBulkEditRequest();
  const scan = useScanRequest();
  if (bulkEdit)
    return (
      <BulkEditView
        key={bulkEdit.hostIds.join()}
        hostIds={bulkEdit.hostIds}
        hosts={hosts.list}
        onClose={clearBulkEditRequest}
      />
    );
  if (sources)
    return <SourcesView request={sources} onClose={clearSourcesRequest} />;
  if (scan) return <ScanView onClose={clearScanRequest} />;
  if (trash) return <TrashPage area="hosts" onBack={closeTrash} />;
  return null;
}

/** A row's menu, which stays mounted so its own dialogs can follow it. */
function useRowMenu(
  onShare: (host: Host) => void,
  onDelete: (host: Host) => void,
) {
  const { t } = useTranslation();
  const hosts = useShell((shell) => shell.hosts);
  const tabs = useShell((shell) => ({
    open: shell.tabs.open,
    connectHost: shell.tabs.connectHost,
    openSingleton: shell.tabs.openSingleton,
  }));
  const [menu, setMenu] = useState<{
    host: Host;
    position: { x: number; y: number };
    open: boolean;
  } | null>(null);
  const element = menu && (
    <HostMenu
      key={menu.host.id}
      host={menu.host}
      position={menu.position}
      open={menu.open}
      onOpenChange={(open) =>
        setMenu((current) => current && { ...current, open })
      }
      onOpenTab={(type, options) =>
        tabs.open(menu.host, type, undefined, options)
      }
      onEditHost={() => hosts.edit(menu.host)}
      onShareHost={() => onShare(menu.host)}
      onDuplicate={() => void duplicateHost(menu.host, t)}
      onDelete={() => onDelete(menu.host)}
    />
  );
  return {
    element,
    open: (host: Host, position: { x: number; y: number }) =>
      setMenu({ host, position, open: true }),
  };
}

/** The share dialog, for the ticked hosts or what the sidebar asked for. */
function useSharing() {
  const [share, setShare] = useState<Host[]>([]);
  // Share picked in the sidebar shows here, where it has room.
  const requested = useShareRequest();
  const element = share.length ? (
    <HostShareModal
      extraHosts={share.slice(1)}
      host={share[0]}
      open
      onClose={() => setShare([])}
    />
  ) : (
    requested && (
      <HostShareModal
        host={"host" in requested ? requested.host : null}
        folder={"folder" in requested ? requested.folder : undefined}
        open
        onClose={clearShareRequest}
      />
    )
  );
  return { element, share: setShare };
}

/** Which rows are on screen, the ones whose stats are worth asking for. */
function useVisibleRows() {
  const [visible, setVisible] = useState(new Set<string>());
  const report = useCallback(
    (rows: Host[]) =>
      setVisible((prev) =>
        prev.size === rows.length && rows.every((h) => prev.has(h.id))
          ? prev
          : new Set(rows.map(keyOf)),
      ),
    [],
  );
  return { visible, report };
}

export function HostsPage({ isVisible = true }: { isVisible?: boolean }) {
  const { t } = useTranslation();
  const hosts = useShell((shell) => shell.hosts);
  const tabs = useShell((shell) => ({
    open: shell.tabs.open,
    connectHost: shell.tabs.connectHost,
    openSingleton: shell.tabs.openSingleton,
  }));
  const mobile = useIsMobile();
  const { has } = usePermissions();
  const policy = useHostPolicy();
  const confirm = useConfirm();
  const view = useViewSettings();
  const [query, setQuery] = useState("");
  const [savingSearch, setSavingSearch] = useState(false);
  const [selected, setSelected] = useState(new Set<string>());
  const [trash, setTrash] = useState(false);
  const { rows, attention, setAttention, setUpdates } = useAttention(
    hosts.list,
    query,
  );
  const { visible, report } = useVisibleRows();
  const table = useHostColumns({
    hosts: hosts.list,
    view,
    mobile,
    isVisible,
    visible,
  });
  const chosen = rows.filter((h) => selected.has(h.id));
  const fieldChange = useFieldChange();
  const sharing = useSharing();
  const remove = (list: Host[]) => void deleteHosts(confirm, list);
  const rowMenu = useRowMenu(
    (host) => sharing.share([host]),
    (host) => remove([host]),
  );
  const addHost = policy.manualCreate
    ? () => requestManage({ kind: "host", hostId: null })
    : undefined;
  const subPage = useSubPage(trash, () => setTrash(false));
  if (subPage) return subPage;
  return (
    <TableLayout
      actions={
        <>
          {addHost && (
            <AddButton
              variant="primary"
              label={t("hosts.addHost")}
              onClick={addHost}
            />
          )}
          <MoreMenu hosts={hosts.list} onTrash={() => setTrash(true)} />
          {chosen.length > 0 && (
            <SelectionMenu
              chosen={chosen}
              onChangeField={(field) => fieldChange.start(field, chosen)}
              onShare={() => sharing.share(chosen)}
              onDelete={() => remove(chosen)}
            />
          )}
        </>
      }
      end={
        <>
          {!hosts.loading && !hosts.list.length && has("sync.sites") && (
            <Button
              onClick={() =>
                tabs.openSingleton("settings", undefined, undefined, {
                  section: "plugin:sync",
                  revealAt: Date.now(),
                })
              }
            >
              {t("hostsPage.linkServer")}
            </Button>
          )}
          <SearchBox value={query} onChange={setQuery} />
          {query.trim() && (
            <Button onClick={() => setSavingSearch(true)}>
              {t("smartFolders.saveAs")}
            </Button>
          )}
          <DocsLink core="hosts" />
          <ViewMenu
            view={view}
            attention={attention}
            onAttention={setAttention}
            mobile={mobile}
            columns={table.optional}
            onlineHeader={table.onlineHeader}
            fieldNames={table.fieldNames}
          />
        </>
      }
      band={fieldChange.band}
    >
      {savingSearch && (
        <SmartFolderDialog
          folder={null}
          rules={[{ field: "text", values: [query.trim()] }]}
          hosts={hosts.list}
          onClose={() => setSavingSearch(false)}
        />
      )}
      <SharedWithYou
        onOpen={(share) =>
          tabs.openSingleton(
            "shared",
            undefined,
            undefined,
            { shareId: share.shareId },
            share.hostName,
          )
        }
      />
      <Table
        columns={table.columns}
        rows={rows}
        rowKey={keyOf}
        tall={mobile}
        label={t("frame.allHosts")}
        groupBy={view.group ? table.folder : undefined}
        selected={selected}
        onSelectedChange={setSelected}
        openOnClick={mobile}
        onRowOpen={(host) => tabs.open(host, "host-overview")}
        onVisibleRowsChange={report}
        onRowMenu={rowMenu.open}
        state={
          <HostsEmpty
            loading={hosts.loading}
            searched={!!query}
            attention={!!attention}
            onAdd={addHost}
          />
        }
      />
      {rowMenu.element}
      {attention && isVisible && (
        <HostUpdateWatch hosts={hosts.list} onChange={setUpdates} />
      )}
      <ComponentSlot slotId="hosts.view" />
      {sharing.element}
    </TableLayout>
  );
}
