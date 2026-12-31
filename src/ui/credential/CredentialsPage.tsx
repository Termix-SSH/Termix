import { credentialsChanged } from "@/lib/change-events";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { TabProps } from "@/app-api";
import { AddButton, Button } from "@/components/button";
import { ActionBandForm } from "@/components/action-band";
import { DocsLink } from "@/components/docs-link";
import { DataSlot } from "@/components/data-view/DataSlot";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { EmptyState } from "@/components/empty-state";
import {
  CopyIcon,
  DuplicateIcon,
  FileDirectoryIcon,
  TerminalIcon,
  KeyIcon,
  LockIcon,
  PencilIcon,
  PeopleIcon,
  PlugIcon,
  ServerIcon,
  SyncIcon,
  TrashIcon,
} from "@/components/icons";
import { TableLayout } from "@/components/layouts/layouts";
import { ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import type { RowAction } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { Table, type TableColumn } from "@/components/table";
import { useConfirm } from "@/components/surface/surface-hooks";
import { useActionSlot } from "@/hooks/use-action-slot";
import { copyToClipboard } from "@/lib/clipboard";
import {
  applyCredentialToHost,
  duplicateCredential,
  getCredentialHealth,
  getCredentials,
  renameCredentialFolder,
  updateCredential,
} from "@/api/credentials-api";
import {
  MANAGE_REQUEST_EVENT,
  takeManageRequest,
} from "@/manage/manage-requests";
import { declareActionSlot, invokeAction } from "@/registry/action-registry";
import { ComponentSlot } from "@/shell/ActionSlot";
import { useShellController } from "@/shell/controller/shell-context";
import { mapCredentials } from "@/sidebar/HostManagerData";
import { CredentialShareModal } from "@/credential/CredentialShareModal";
import { useUnsavedGuard } from "@/hosts/editor/use-unsaved-guard";
import type { Credential, Host } from "@/types/ui-types";
import { CredentialForm } from "./CredentialForm";
import { attentionOf } from "./credential-attention";
import { AttentionBadges } from "./CredentialState";
import { useSecretAge } from "@/credential/use-secret-age";
import { TestCredentialRow } from "./TestCredentialRow";
import { parseStamp, type CredentialHealth } from "@/types/credential-health";
import { useIsMobile } from "@/hooks/use-mobile";
import { lazyPart } from "@/lib/lazy-part";
import { deleteCredentials } from "@/trash/delete";
import { KNOWN_HOSTS_PAGE } from "@/hosts/known-hosts/page-id";
import {
  deployKeyCommand,
  filterCredentials,
  kindOf,
} from "./credential-columns";

type Editing = {
  credential: Credential | null;
  forHost: Host | null;
  round: number;
};

const KnownHostsPage = lazyPart(() =>
  import("@/hosts/known-hosts/KnownHostsPage").then((m) => m.KnownHostsPage),
);

const TrashPage = lazyPart(() =>
  import("@/trash/TrashPage").then((m) => m.TrashPage),
);
const TRASH_PAGE = "trash";

const LoginChangePage = lazyPart(() =>
  import("./change/LoginChangePage").then((m) => m.LoginChangePage),
);

declareActionSlot({
  id: "credentials.pages",
  accepts: ["component"],
  fit: "content",
});

/** All credentials in a table, with add and edit on the short form. */
export function CredentialsPage({ tab }: Partial<TabProps>) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const { hosts, tabs } = useShellController();
  const confirm = useConfirm();
  const guard = useUnsavedGuard(tab?.id ?? "credentials");
  const [list, setList] = useState<Credential[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [folder, setFolder] = useState<string | null>(null);
  const [group, setGroup] = useState(
    () => localStorage.getItem("termix.credentials.group") === "1",
  );
  const [selected, setSelected] = useState(new Set<string>());
  const [health, setHealth] = useState<CredentialHealth>({});
  const [onlyAttention, setOnlyAttention] = useState(false);
  const [testing, setTesting] = useState<Credential | null>(null);
  const secretAge = useSecretAge();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [share, setShare] = useState<Credential | null>(null);
  const [move, setMove] = useState<{ ids: string[]; value: string } | null>(
    null,
  );
  const [rename, setRename] = useState<{ from: string; value: string } | null>(
    null,
  );
  const plugins = useActionSlot("credentials.rowActions").filter(
    (item) => item.kind !== "component" && item.kind !== "data",
  );

  const pages = useActionSlot("credentials.pages").filter(
    (item) => item.kind === "component" && item.component,
  );
  const [pageId, setPageId] = useState<string | null>(null);
  const [loginChange, setLoginChange] = useState<{
    credentialId?: number;
    changeId?: string;
  } | null>(null);
  // A click on its job brings the change here, also when the tab was open.
  const jobData = tab?.data;
  useEffect(() => {
    if (typeof jobData?.changeId !== "string") return;
    setEditing(null);
    setPageId(null);
    setLoginChange({ changeId: jobData.changeId });
  }, [jobData]);
  const openPage = pages.find((page) => page.actionId === pageId)?.component;

  const reload = useCallback(async () => {
    try {
      setList(mapCredentials(await getCredentials()));
    } catch {
      toast.error(t("credentials.loadFailed"));
    } finally {
      setLoading(false);
    }
    // Extra to the list, so a failure here just shows no marks.
    try {
      setHealth((await getCredentialHealth()) ?? {});
    } catch {
      setHealth({});
    }
  }, [t]);

  useEffect(() => {
    void reload();
    return credentialsChanged.subscribe(() => void reload());
  }, [reload]);

  // Picks up "edit this credential" from anywhere, once the list is in.
  useEffect(() => {
    if (loading) return;
    const take = () => {
      const request = takeManageRequest<"credential" | "credential-page">(
        (item) =>
          item.kind === "credential" ||
          item.kind === "credential-page" ||
          (item.kind === "browse" && item.mode === "credentials"),
      );
      if (request?.kind === "credential-page") {
        setEditing(null);
        setPageId(request.pageId);
        return;
      }
      if (!request || request.kind !== "credential") return;
      const credential =
        list.find((item) => item.id === request.credentialId) ?? null;
      if (request.credentialId && !credential) return;
      const forHost = request.forHostId
        ? (hosts.list.find((host) => host.id === request.forHostId) ?? null)
        : null;
      setPageId(null);
      setEditing({ credential, forHost, round: Date.now() });
    };
    take();
    window.addEventListener(MANAGE_REQUEST_EVENT, take);
    return () => window.removeEventListener(MANAGE_REQUEST_EVENT, take);
  }, [loading, list, hosts.list]);

  const usedBy = useMemo(() => {
    const counts = new Map<string, number>();
    for (const host of hosts.list) {
      if (!host.credentialId) continue;
      const id = String(host.credentialId);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [hosts.list]);

  const folders = useMemo(
    () =>
      [...new Set(list.map((item) => item.folder).filter(Boolean))].sort(
        (a, b) => a!.localeCompare(b!),
      ) as string[],
    [list],
  );
  const attention = useMemo(
    () => new Map(list.map((item) => [item.id, attentionOf(item, health)])),
    [list, health],
  );
  const attentionCount = list.filter(
    (item) => attention.get(item.id)?.length,
  ).length;
  const rows = useMemo(
    () =>
      filterCredentials(list, query).filter(
        (item) =>
          (folder === null || (item.folder ?? "") === folder) &&
          (!onlyAttention || !!attention.get(item.id)?.length),
      ),
    [list, query, folder, onlyAttention, attention],
  );
  const chosen = rows.filter((item) => selected.has(item.id) && !item.isShared);

  const remove = async (items: Credential[]) => {
    if (await deleteCredentials(confirm, items)) setSelected(new Set());
  };

  const clone = async (item: Credential) => {
    try {
      await duplicateCredential(Number(item.id), {
        name: t("credentials.clonedCredentialName", {
          name: item.name,
          // Saved, so no direction marks.
          interpolation: { escapeValue: false },
        }),
      });
      credentialsChanged.notify();
      toast.success(t("credentials.clonedCredential", { name: item.name }));
    } catch {
      toast.error(t("credentials.failedToCloneCredential"));
    }
  };

  const saveMove = async () => {
    if (!move) return;
    let failed = 0;
    for (const id of move.ids) {
      try {
        await updateCredential(Number(id), { folder: move.value.trim() });
      } catch {
        failed++;
      }
    }
    if (failed) toast.error(t("credentials.failedToMoveCredential"));
    setMove(null);
    credentialsChanged.notify();
  };

  const saveRename = async () => {
    if (!rename || !rename.value.trim()) return;
    try {
      await renameCredentialFolder(rename.from, rename.value.trim());
      if (folder === rename.from) setFolder(rename.value.trim());
      setRename(null);
      credentialsChanged.notify();
    } catch {
      toast.error(t("credentials.failedToRenameFolder"));
    }
  };

  const edit = (credential: Credential | null) =>
    setEditing({ credential, forHost: null, round: Date.now() });

  const copy = async (text: string, message: string) => {
    if (await copyToClipboard(text)) toast.success(message);
    else toast.error(t("common.copyFailed"));
  };

  const actionsFor = (item: Credential): RowAction[] => {
    const canEdit = !item.isShared || item.permissionLevel === "manage";
    const own = !item.isShared;
    const actions: RowAction[] = [];
    if (canEdit) {
      actions.push({
        id: "edit",
        label: t("credentials.editCredentialAction"),
        icon: <PencilIcon />,
        onSelect: () => edit(item),
      });
    }
    const { publicKey } = item;
    if (publicKey) {
      actions.push({
        id: "copy-public",
        label: t("credentials.copyPublicKey"),
        icon: <CopyIcon />,
        onSelect: () => void copy(publicKey, t("hosts.publicKeyCopied")),
      });
      actions.push({
        id: "copy-deploy",
        label: t("credentials.copyDeployCommand"),
        icon: <TerminalIcon />,
        onSelect: () =>
          void copy(
            deployKeyCommand(publicKey),
            t("credentials.deployCommandCopied"),
          ),
      });
    }
    actions.push({
      id: "test",
      label: t("credentialChecks.test"),
      icon: <SyncIcon />,
      onSelect: () => setTesting(item),
    });
    if (own) {
      actions.push({
        id: "change-on-hosts",
        label: t("credentials.changeOnHosts"),
        icon: <ServerIcon />,
        onSelect: () => setLoginChange({ credentialId: Number(item.id) }),
      });
    }
    if (canEdit) {
      actions.push({
        id: "share",
        label: t("credentials.shareCredentialAction"),
        icon: <PeopleIcon />,
        onSelect: () => setShare(item),
      });
    }
    for (const plugin of plugins) {
      actions.push({
        id: plugin.actionId,
        label: t(plugin.titleKey),
        icon: <PlugIcon />,
        onSelect: () => {
          void invokeAction(plugin.actionId, {
            id: item.id,
            name: item.name,
          });
        },
      });
    }
    if (own) {
      actions.push(
        {
          id: "clone",
          label: t("credentials.cloneCredentialAction"),
          icon: <DuplicateIcon />,
          separator: true,
          onSelect: () => void clone(item),
        },
        {
          id: "move",
          label: t("hostsPage.move"),
          icon: <FileDirectoryIcon />,
          onSelect: () => setMove({ ids: [item.id], value: item.folder ?? "" }),
        },
        {
          id: "delete",
          label: t("common.delete"),
          icon: <TrashIcon />,
          danger: true,
          onSelect: () => void remove([item]),
        },
      );
    }
    return actions;
  };

  const columns: TableColumn<Credential>[] = [
    {
      id: "name",
      header: t("credentials.columnName"),
      width: 142,
      sortValue: (item) => item.name.toLocaleLowerCase(),
      cell: (item) => (
        <div className="flex min-w-0 items-center gap-2">
          {item.type === "key" ? (
            <KeyIcon className="size-icon shrink-0" />
          ) : (
            <LockIcon className="size-icon shrink-0" />
          )}
          {mobile ? (
            <div className="min-w-0 flex-1">
              <div className="truncate">{item.name}</div>
              <div className="flex min-w-0 gap-2 text-small text-fg-dim">
                <span className="shrink-0">
                  {t(`credentials.kind.${kindOf(item)}`)}
                </span>
                {item.username && (
                  <span className="min-w-0 truncate font-mono">
                    {item.username}
                  </span>
                )}
                <span className="shrink-0">
                  {t("credentials.hostCount", {
                    count: usedBy.get(item.id) ?? 0,
                  })}
                </span>
                <AttentionBadges items={attention.get(item.id) ?? []} />
              </div>
            </div>
          ) : (
            <span className="min-w-0 truncate">{item.name}</span>
          )}
          {!mobile && !!item.tags?.length && (
            <span className="min-w-0 truncate text-small text-fg-dim">
              {item.tags.join(", ")}
            </span>
          )}
          {item.isShared && (
            <span
              className="shrink-0 text-small text-fg-dim"
              title={t("credentials.sharedBy", {
                owner: item.ownerUsername ?? "",
              })}
            >
              {t("credentials.sharedBadge")}
            </span>
          )}
          <DataSlot
            slotId="credentials.badges"
            rowKey={item.id}
            context={{ credentialId: Number(item.id) }}
          />
        </div>
      ),
    },
    {
      id: "kind",
      header: t("credentials.columnKind"),
      width: 92,
      sortValue: (item) => kindOf(item),
      cell: (item) => t(`credentials.kind.${kindOf(item)}`),
    },
    {
      id: "user",
      header: t("credentials.columnUser"),
      width: 68,
      sortValue: (item) => item.username,
      cell: (item) => item.username || "-",
      mono: true,
    },
    {
      id: "used",
      header: t("credentials.columnUsedBy"),
      width: 76,
      align: "end",
      sortValue: (item) => usedBy.get(item.id) ?? 0,
      cell: (item) =>
        t("credentials.hostCount", { count: usedBy.get(item.id) ?? 0 }),
    },
    {
      id: "attention",
      header: t("credentialChecks.attention"),
      width: 144,
      sortValue: (item) => attention.get(item.id)?.length ?? 0,
      cell: (item) => <AttentionBadges items={attention.get(item.id) ?? []} />,
    },
    {
      id: "changed",
      header: t("credentialChecks.secretChanged"),
      width: 120,
      sortValue: (item) => parseStamp(item.secretChangedAt)?.getTime() ?? 0,
      cell: (item) => secretAge(item),
    },
    {
      id: "folder",
      header: t("hostsPage.folder"),
      minWidth: 88,
      sortValue: (item) => item.folder ?? "",
      cell: (item) => item.folder || "-",
      dim: true,
    },
  ];

  if (loginChange) {
    return (
      <LoginChangePage
        key={loginChange.changeId ?? loginChange.credentialId}
        {...loginChange}
        onBack={() => setLoginChange(null)}
      />
    );
  }

  if (pageId === KNOWN_HOSTS_PAGE) {
    return <KnownHostsPage onBack={() => setPageId(null)} />;
  }

  if (pageId === TRASH_PAGE) {
    return <TrashPage area="credentials" onBack={() => setPageId(null)} />;
  }

  if (openPage) {
    const Page = openPage;
    return <Page onBack={() => setPageId(null)} />;
  }

  if (editing) {
    return (
      <CredentialForm
        key={`${editing.credential?.id ?? "new"}:${editing.round}`}
        credential={editing.credential}
        forHost={editing.forHost}
        health={editing.credential ? health[editing.credential.id] : undefined}
        folders={folders}
        hosts={hosts.list}
        onDirtyChange={guard.setDirty}
        subPage
        onDone={async (saved, options) => {
          guard.setDirty(false);
          const host = editing.forHost;
          setEditing(null);
          if (!host || !saved) return;
          if (options?.savedAsNew) {
            try {
              await applyCredentialToHost(Number(saved.id), Number(host.id));
              await hosts.reload();
            } catch {
              toast.error(t("hosts.failedToSaveCredentialAsNew"));
            }
          }
          // Back to the host the credential was opened from.
          tabs.open(host, "host-edit", undefined, {
            data: { group: "login" },
          });
        }}
      />
    );
  }

  return (
    <TableLayout
      places={
        folders.length > 0 && (
          <div role="group" aria-label={t("hostsPage.folder")}>
            <ListRow
              title={t("credentials.allCredentials")}
              selected={folder === null}
              onSelect={() => setFolder(null)}
            />
            {folders.map((name) => (
              <ListRow
                key={name}
                icon={<FileDirectoryIcon className="size-icon" />}
                title={name}
                end={list.filter((item) => item.folder === name).length}
                selected={folder === name}
                onSelect={() => setFolder(name)}
                menu={[
                  {
                    id: "rename",
                    label: t("credentials.renameFolder"),
                    icon: <PencilIcon />,
                    onSelect: () => setRename({ from: name, value: name }),
                  },
                ]}
              />
            ))}
          </div>
        )
      }
      actions={
        <>
          <AddButton
            variant="primary"
            label={t("credentials.addCredential")}
            onClick={() => edit(null)}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button>{t("credentials.more")}</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={() => setPageId(KNOWN_HOSTS_PAGE)}>
                <ServerIcon />
                {t("credentials.knownHosts")}
              </DropdownMenuItem>
              {pages.map((page) => {
                const Icon = page.icon ?? KeyIcon;
                return (
                  <DropdownMenuItem
                    key={page.actionId}
                    onSelect={() => setPageId(page.actionId)}
                  >
                    <Icon />
                    {t(page.titleKey)}
                  </DropdownMenuItem>
                );
              })}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setPageId(TRASH_PAGE)}>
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
                  onSelect={() =>
                    setMove({ ids: chosen.map((item) => item.id), value: "" })
                  }
                >
                  <FileDirectoryIcon />
                  {t("hostsPage.move")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => void remove(chosen)}
                >
                  <TrashIcon />
                  {t("common.delete")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </>
      }
      end={
        <>
          <SearchBox value={query} onChange={setQuery} />
          {(attentionCount > 0 || onlyAttention) && (
            <Button
              variant={onlyAttention ? "primary" : undefined}
              aria-pressed={onlyAttention}
              onClick={() => setOnlyAttention(!onlyAttention)}
            >
              {t("credentialChecks.needsAttentionCount", {
                count: attentionCount,
              })}
            </Button>
          )}
          <DocsLink core="credentials" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button>{t("hostsPage.view")}</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuCheckboxItem
                checked={group}
                onCheckedChange={(value) => {
                  setGroup(value);
                  localStorage.setItem(
                    "termix.credentials.group",
                    value ? "1" : "0",
                  );
                }}
              >
                {t("hostsPage.group")}
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
      band={
        testing ? (
          <TestCredentialRow
            key={testing.id}
            credential={testing}
            hosts={hosts.list}
            onClose={() => setTesting(null)}
          />
        ) : (
          (move || rename) && (
            <ActionBandForm
              label={
                move
                  ? t("credentials.moveCount", { count: move.ids.length })
                  : t("credentials.renameFolderNamed", { name: rename!.from })
              }
              placeholder={move ? t("hostsPage.noFolder") : undefined}
              suggestions={move ? folders : undefined}
              value={move ? move.value : (rename?.value ?? "")}
              onChange={(value) =>
                move
                  ? setMove({ ...move, value })
                  : setRename(rename && { ...rename, value })
              }
              canSave={!!move || !!rename?.value.trim()}
              onSave={() => void (move ? saveMove() : saveRename())}
              onCancel={() => {
                setMove(null);
                setRename(null);
              }}
            />
          )
        )
      }
    >
      <Table
        columns={mobile ? columns.slice(0, 1) : columns}
        rows={rows}
        rowKey={(item) => item.id}
        tall={mobile}
        openOnClick={mobile}
        label={t("nav.credentials")}
        groupBy={
          group ? (item) => item.folder || t("hostsPage.noFolder") : undefined
        }
        selected={selected}
        onSelectedChange={setSelected}
        onRowOpen={(item) => {
          if (!item.isShared || item.permissionLevel === "manage") edit(item);
        }}
        rowActions={actionsFor}
        state={
          loading ? (
            <LoadingState />
          ) : (
            <EmptyState
              icon={KeyIcon}
              title={t(
                onlyAttention
                  ? "credentialChecks.noneNeedAttention"
                  : query
                    ? "credentials.noMatch"
                    : "credentials.noCredentialsFound",
              )}
              hint={
                query || onlyAttention ? undefined : t("credentials.emptyHint")
              }
              action={
                !query &&
                !onlyAttention && (
                  <AddButton
                    label={t("credentials.addCredential")}
                    onClick={() => edit(null)}
                  />
                )
              }
            />
          )
        }
      />
      {share && (
        <CredentialShareModal
          credential={share}
          onClose={() => setShare(null)}
        />
      )}
      {/* Plugins mount their own credential views here. */}
      <ComponentSlot slotId="credentials.panel" />
    </TableLayout>
  );
}
