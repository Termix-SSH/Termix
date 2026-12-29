import { lazyPart } from "@/lib/lazy-part";
import {
  DownloadIcon,
  FileDirectoryIcon,
  PeopleIcon,
  PencilIcon,
  PlugIcon,
  ServerIcon,
  SyncIcon,
  TagIcon,
  TrashIcon,
  SearchIcon,
} from "@/components/icons";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useHostStatus } from "@/lib/server-status.js";
import { Meter } from "@/components/meter";
import { useHostStats } from "./host-stats";
import { useHasHostUptime, useHostUptime } from "./host-uptime";
import { formatPercent } from "../../types/host-status/history.js";
import {
  address,
  customFieldNames,
  fieldValue,
  filterHosts,
  keyOf,
  lastSeen,
  nameOf,
  statSort,
  tags,
} from "./host-columns";
import { hostHasMetrics } from "@/features/host-metrics/host-filter";
import { usePermissions } from "@/hooks/use-permissions";
import { Table, type TableColumn } from "@/components/table";
import { SharedWithYou } from "@/features/session-sharing/SharedWithYou";
import { TableLayout } from "@/components/layouts/layouts";
import { SearchBox } from "@/components/search-box";
import { AddButton, Button } from "@/components/button";
import { ActionBandForm } from "@/components/action-band";
import { DocsLink } from "@/components/docs-link";
import { EmptyState } from "@/components/empty-state";
import { LoadingState } from "@/components/loading-state";
import { DataSlot } from "@/components/data-view/DataSlot";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuSeparator,
} from "@/components/dropdown-menu";
import { HostLeadingIcon } from "@/sidebar/HostLeadingIcon";
import { HostItem } from "@/sidebar/tree/HostItem/HostItem";
import { ImportHostsButton } from "./ImportHostsButton";
import { duplicateHost } from "./duplicate-host";
import { CustomFieldValue } from "./CustomFieldValue";
import { ActionSlot, ComponentSlot } from "@/shell/ActionSlot";
import { useShellController } from "@/shell/controller/shell-context";
import { bulkUpdateSSHHosts } from "@/api/ssh-host-management-api";
import { deleteHosts } from "@/trash/delete";
import { useConfirm } from "@/components/surface/surface-hooks.js";
import { toast } from "sonner";
import { requestManage } from "@/manage/manage-requests";
import { useIsMobile } from "@/hooks/use-mobile";
import { canDeleteHost, canShareHost } from "@/hosts/editor/host-permissions";
import { useHostPolicy } from "@/hosts/use-host-policy";
import type { Host } from "@/types/ui-types";
import type { UpdateStatus } from "../../types/host-metrics/metrics";
import { cn } from "@/lib/utils";
import {
  clearShareRequest,
  useShareRequest,
  clearScanRequest,
  requestScan,
  useScanRequest,
} from "./page-requests";
import {
  clearSourcesRequest,
  requestBulkEdit,
  requestSources,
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

/** One host's status, so a status change redraws only that host's row. */
function useRowStatus(host: Host) {
  return useHostStatus(Number(host.id), host.statusCheckEnabled !== false);
}

function NameCell({ host, children }: { host: Host; children: ReactNode }) {
  return (
    <div
      className={cn(
        "min-w-0 truncate",
        useRowStatus(host) === "offline" && "text-fg-dim",
      )}
    >
      {children}
    </div>
  );
}

function StatusStatCell({
  host,
  field,
  stats,
}: {
  host: Host;
  field: "cpu" | "memory" | "disk" | "uptime";
  stats: boolean;
}) {
  const { t } = useTranslation();
  const status = useRowStatus(host);
  if (stats && status === "online")
    return <StatCell host={host} field={field} />;
  if (field !== "uptime") return "-";
  return status === "offline" ? t("hostsPage.offline") : lastSeen(host);
}

function RowStatsSlot({ host }: { host: Host }) {
  const online = useRowStatus(host) === "online";
  return (
    <DataSlot
      slotId="dashboard.hostRow"
      rowKey={host.id}
      context={{
        host,
        hostId: Number(host.id),
        statColumns: true,
        online,
      }}
      layout="inline"
    />
  );
}

function StatCell({
  host,
  field,
}: {
  host: Host;
  field: "cpu" | "memory" | "disk" | "uptime";
}) {
  const stats = useHostStats(Number(host.id));
  if (field === "uptime") return stats?.uptime?.formatted || lastSeen(host);
  const percent = stats?.[field]?.percent ?? null;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Meter percent={percent} className="min-w-0 flex-1" />
      <span className="shrink-0 font-mono">
        {percent === null ? "-" : Math.round(percent) + "%"}
      </span>
    </div>
  );
}

export function HostsPage({ isVisible = true }: { isVisible?: boolean }) {
  const { t } = useTranslation();
  const { hosts, tabs } = useShellController();
  const mobile = useIsMobile();
  const { has } = usePermissions();
  const policy = useHostPolicy();
  const [menu, setMenu] = useState<{
    host: Host;
    position: { x: number; y: number };
    open: boolean;
  } | null>(null);
  const [query, setQuery] = useState("");
  const [savingSearch, setSavingSearch] = useState(false);
  const [selected, setSelected] = useState(new Set<string>());
  const [share, setShare] = useState<Host | null>(null);
  // Share picked in the sidebar shows here, where it has room.
  const requested = useShareRequest();
  const [group, setGroup] = useState(
    () => localStorage.getItem("termix.hosts.group") === "1",
  );
  const [hidden, setHidden] = useState(
    () =>
      new Set(
        (localStorage.getItem("termix.hosts.hidden") ?? "")
          .split(",")
          .filter(Boolean),
      ),
  );
  // Custom field columns are picked one by one and start off.
  const [fields, setFields] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem("termix.hosts.fields") ?? "[]",
      );
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const fieldNames = useMemo(() => customFieldNames(hosts.list), [hosts.list]);
  const showField = (key: string, on: boolean) => {
    const next = [...fields.filter((item) => item !== key)];
    if (on) next.push(key);
    setFields(next);
    localStorage.setItem("termix.hosts.fields", JSON.stringify(next));
  };
  // Off until asked for, unlike the other columns.
  const [showOnline, setShowOnline] = useState(
    () => localStorage.getItem("termix.hosts.online") === "1",
  );
  const hasUptime = useHasHostUptime();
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
  const [attention, setAttention] = useState<"updates" | "restart" | null>(
    null,
  );
  const [updates, setUpdates] = useState(new Map<number, UpdateStatus>());
  const rows = useMemo(() => {
    const found = filterHosts(hosts.list, query);
    if (!attention) return found;
    return found.filter((host) => {
      const status = updates.get(Number(host.id));
      return attention === "updates" ? !!status?.pending : status?.rebootNeeded;
    });
  }, [hosts.list, query, attention, updates]);
  const filtered = !!query || !!attention;
  const chosen = rows.filter((h) => selected.has(h.id));
  const confirm = useConfirm();
  const [change, setChange] = useState<{
    field: "folder" | "tag";
    ids: number[];
  } | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [shareQueue, setShareQueue] = useState<Host[]>([]);
  const editSelected = (field: "folder" | "tag") => {
    setValue("");
    setChange({ field, ids: chosen.map((h) => Number(h.id)) });
  };
  const remove = (list: Host[]) => deleteHosts(confirm, list);
  const [trash, setTrash] = useState(false);
  const save = async () => {
    if (!change || busy) return;
    setBusy(true);
    try {
      const result = await bulkUpdateSSHHosts(
        change.ids,
        change.field === "folder"
          ? { folder: value.trim() }
          : { addTags: [value.trim()] },
      );
      if (result.failed) throw new Error();
      setChange(null);
    } catch {
      toast.error(t("hostsPage.saveFailed"));
    } finally {
      setBusy(false);
      await hosts.reload();
    }
  };
  const open = (host: Host) => tabs.open(host, "host-overview");
  const folder = (host: Host) => host.folder || t("hostsPage.noFolder");
  const columns: TableColumn<Host>[] = [
    {
      id: "name",
      header: t("hostsPage.name"),
      width: 160,
      sortValue: nameOf,
      cell: (h) => (
        <div className="flex min-w-0 items-center gap-2">
          <HostLeadingIcon
            host={h}
            fallback={<ServerIcon className="size-icon shrink-0" />}
          />
          <NameCell host={h}>
            {nameOf(h)}
            {mobile && (
              <div className="flex min-w-0 gap-2 text-small text-fg-dim">
                <span className="min-w-0 truncate font-mono">{address(h)}</span>
                {h.folder && <span className="shrink-0">{h.folder}</span>}
              </div>
            )}
          </NameCell>
        </div>
      ),
    },
    {
      id: "address",
      header: t("hostsPage.address"),
      width: 160,
      sortValue: address,
      cell: address,
      mono: true,
    },
    {
      id: "folder",
      header: t("hostsPage.folder"),
      width: 96,
      sortValue: folder,
      cell: folder,
    },
    {
      id: "tags",
      header: t("hostsPage.tags"),
      width: 88,
      sortValue: tags,
      cell: tags,
    },
    ...(["cpu", "memory", "disk", "uptime"] as const).map((field) => ({
      id: field,
      header: t("hostsPage." + field),
      width: { cpu: 72, memory: 88, disk: 72, uptime: 108 }[field],
      sortValue: (host: Host) => statSort(host, field),
      cell: (host: Host) => (
        <StatusStatCell
          host={host}
          field={field}
          stats={
            isVisible &&
            visible.has(host.id) &&
            hostHasMetrics(host) &&
            has("host-metrics.use")
          }
        />
      ),
    })),
    {
      id: "stats",
      header: t("hostsPage.stats"),
      minWidth: 96,
      cell: (h) => isVisible && visible.has(h.id) && <RowStatsSlot host={h} />,
    },
  ];
  const fieldColumns: TableColumn<Host>[] = fieldNames
    .filter((name) => fields.includes(name.toLowerCase()))
    .map((name) => ({
      id: `field:${name.toLowerCase()}`,
      header: name,
      width: 120,
      sortValue: (host: Host) => fieldValue(host, name),
      cell: (host: Host) => <CustomFieldValue value={fieldValue(host, name)} />,
    }));
  const uptime = useHostUptime(
    showOnline && !mobile && isVisible ? [...visible].sort().join(",") : "",
  );
  const onlineColumn: TableColumn<Host> = {
    id: "online",
    header: t("hostsPage.online30"),
    width: 130,
    sortValue: (h) => uptime[h.id] ?? -1,
    cell: (h) => formatPercent(uptime[h.id] ?? null),
  };
  const shown = columns.filter((c) => !hidden.has(c.id));
  if (showOnline && hasUptime) shown.splice(shown.length - 1, 0, onlineColumn);
  const addHost = () => requestManage({ kind: "host", hostId: null });
  const sources = useSourcesRequest();
  const bulkEdit = useBulkEditRequest();
  const scan = useScanRequest();
  const folders = [
    ...new Set(hosts.list.map((h) => h.folder).filter(Boolean)),
  ].sort((a, b) => a.localeCompare(b));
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
  if (trash) return <TrashPage area="hosts" onBack={() => setTrash(false)} />;
  return (
    <TableLayout
      actions={
        <>
          {policy.manualCreate && (
            <AddButton
              variant="primary"
              label={t("hosts.addHost")}
              onClick={addHost}
            />
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button>{t("hostsPage.more")}</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <ActionSlot
                slotId="hosts.importMenu"
                renderItem={(item, invoke) => {
                  const Icon = item.icon;
                  return (
                    <>
                      {/* Export and backup follow the imports. */}
                      {item.actionId === "import-export.export" && (
                        <DropdownMenuSeparator />
                      )}
                      <DropdownMenuItem onSelect={invoke}>
                        {Icon && <Icon />}
                        {t(item.titleKey)}
                      </DropdownMenuItem>
                    </>
                  );
                }}
              />
              <ComponentSlot
                slotId="hosts.importMenu"
                props={{ hosts: hosts.list }}
              />
              {has("network.scan") && (
                <DropdownMenuItem onSelect={requestScan}>
                  <SearchIcon />
                  {t("hostsPage.findOnNetwork")}
                </DropdownMenuItem>
              )}
              {has("hosts.create") && (
                <>
                  <DropdownMenuSeparator className="first:hidden" />
                  <DropdownMenuItem
                    onSelect={() => requestSources({ view: "list" })}
                  >
                    <SyncIcon />
                    {t("hostSources.title")}
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuSeparator className="first:hidden" />
              <DropdownMenuItem onSelect={() => setTrash(true)}>
                <TrashIcon />
                {t("hostsPage.trash")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {chosen.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button>
                  {t("hostsPage.selected", { count: chosen.length })}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem
                  onSelect={() => chosen.forEach((h) => tabs.connectHost(h))}
                >
                  <PlugIcon />
                  {t("common.connect")}
                </DropdownMenuItem>
                {has("hosts.edit") && (
                  <DropdownMenuItem
                    onSelect={() =>
                      requestBulkEdit({ hostIds: chosen.map((h) => h.id) })
                    }
                  >
                    <PencilIcon />
                    {t("bulkEdit.menu")}
                  </DropdownMenuItem>
                )}
                {chosen.every(canDeleteHost) && (
                  <>
                    <DropdownMenuItem onSelect={() => editSelected("folder")}>
                      <FileDirectoryIcon />
                      {t("hostsPage.move")}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => editSelected("tag")}>
                      <TagIcon />
                      {t("hostsPage.addTag")}
                    </DropdownMenuItem>
                  </>
                )}
                {chosen.every(canShareHost) && (
                  <DropdownMenuItem
                    onSelect={() => {
                      setShare(chosen[0]);
                      setShareQueue(chosen.slice(1));
                    }}
                  >
                    <PeopleIcon />
                    {t("hosts.shareHost")}
                  </DropdownMenuItem>
                )}
                <ActionSlot
                  slotId="hosts.selectionActions"
                  context={() => [chosen.map(keyOf)]}
                  when={{ hosts: chosen }}
                  renderItem={(item, invoke) => {
                    const Icon = item.icon ?? DownloadIcon;
                    return (
                      <DropdownMenuItem onSelect={invoke}>
                        <Icon />
                        {t(item.titleKey)}
                      </DropdownMenuItem>
                    );
                  }}
                />
                {chosen.every(canDeleteHost) && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => void remove(chosen)}
                    >
                      <TrashIcon />
                      {t("common.delete")}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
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
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button>{t("hostsPage.view")}</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuCheckboxItem
                checked={group}
                onCheckedChange={(v) => {
                  setGroup(v);
                  localStorage.setItem("termix.hosts.group", v ? "1" : "0");
                }}
              >
                {t("hostsPage.group")}
              </DropdownMenuCheckboxItem>
              {has("host-metrics.use") &&
                (["updates", "restart"] as const).map((id) => (
                  <DropdownMenuCheckboxItem
                    key={id}
                    checked={attention === id}
                    onCheckedChange={(v) => setAttention(v ? id : null)}
                  >
                    {t(`hostsPage.only.${id}`)}
                  </DropdownMenuCheckboxItem>
                ))}
              {!mobile &&
                columns.slice(1).map((c) => (
                  <DropdownMenuCheckboxItem
                    key={c.id}
                    checked={!hidden.has(c.id)}
                    onCheckedChange={(v) => {
                      const next = new Set(hidden);
                      if (v) next.delete(c.id);
                      else next.add(c.id);
                      setHidden(next);
                      localStorage.setItem(
                        "termix.hosts.hidden",
                        [...next].join(","),
                      );
                    }}
                  >
                    {c.header}
                  </DropdownMenuCheckboxItem>
                ))}
              {!mobile && hasUptime && (
                <DropdownMenuCheckboxItem
                  checked={showOnline}
                  onCheckedChange={(v) => {
                    setShowOnline(v);
                    localStorage.setItem("termix.hosts.online", v ? "1" : "0");
                  }}
                >
                  {onlineColumn.header}
                </DropdownMenuCheckboxItem>
              )}
              {!mobile && fieldNames.length > 0 && <DropdownMenuSeparator />}
              {!mobile &&
                fieldNames.map((name) => (
                  <DropdownMenuCheckboxItem
                    key={`field:${name}`}
                    checked={fields.includes(name.toLowerCase())}
                    onCheckedChange={(on) => showField(name.toLowerCase(), on)}
                  >
                    {name}
                  </DropdownMenuCheckboxItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
      band={
        change && (
          <ActionBandForm
            label={t(
              change.field === "folder"
                ? "hostsPage.moveCount"
                : "hostsPage.addTagCount",
              { count: change.ids.length },
            )}
            placeholder={
              change.field === "folder" ? t("hostsPage.noFolder") : undefined
            }
            suggestions={change.field === "folder" ? folders : undefined}
            value={value}
            onChange={setValue}
            busy={busy}
            canSave={change.field === "folder" || !!value.trim()}
            onSave={() => void save()}
            onCancel={() => setChange(null)}
          />
        )
      }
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
        columns={mobile ? columns.slice(0, 1) : [...shown, ...fieldColumns]}
        rows={rows}
        rowKey={keyOf}
        tall={mobile}
        label={t("frame.allHosts")}
        groupBy={group ? folder : undefined}
        selected={selected}
        onSelectedChange={setSelected}
        openOnClick={mobile}
        onRowOpen={open}
        onVisibleRowsChange={report}
        onRowMenu={(host, position) => setMenu({ host, position, open: true })}
        state={
          hosts.loading ? (
            <LoadingState />
          ) : (
            <EmptyState
              icon={ServerIcon}
              title={t(filtered ? "hostsPage.noMatch" : "hostsPage.empty")}
              hint={
                attention
                  ? t("hostsPage.only.hint")
                  : filtered
                    ? undefined
                    : t("hostsPage.emptyHint")
              }
              action={
                !filtered &&
                policy.manualCreate && (
                  <div className="flex flex-wrap justify-center gap-2">
                    <AddButton label={t("hosts.addHost")} onClick={addHost} />
                    <ImportHostsButton />
                  </div>
                )
              }
            />
          )
        }
      />
      {menu && (
        <HostItem
          key={menu.host.id}
          host={menu.host}
          menuAnchor={menu.position}
          isMenuOpen={menu.open}
          onMenuOpenChange={(open) =>
            setMenu((current) => current && { ...current, open })
          }
          onOpenTab={(type, options) =>
            tabs.open(menu.host, type, undefined, options)
          }
          onEditHost={() => hosts.edit(menu.host)}
          onShareHost={() => setShare(menu.host)}
          onDuplicate={() => void duplicateHost(menu.host, t)}
          onDelete={() => void remove([menu.host])}
        />
      )}
      {attention && isVisible && (
        <HostUpdateWatch hosts={hosts.list} onChange={setUpdates} />
      )}
      <ComponentSlot slotId="hosts.view" />
      {share && (
        <HostShareModal
          extraHosts={shareQueue}
          host={share}
          open
          onClose={() => {
            setShare(null);
            setShareQueue([]);
          }}
        />
      )}
      {!share && requested && (
        <HostShareModal
          host={"host" in requested ? requested.host : null}
          folder={"folder" in requested ? requested.folder : undefined}
          open
          onClose={clearShareRequest}
        />
      )}
    </TableLayout>
  );
}
