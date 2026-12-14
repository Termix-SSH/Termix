import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { TabProps } from "@/app-api";
import { Button } from "@/components/button";
import { DataSlot } from "@/components/data-view/DataSlot";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { EmptyState } from "@/components/empty-state";
import {
  CopyIcon,
  FileDirectoryIcon,
  TerminalIcon,
  KeyIcon,
  LockIcon,
  PencilIcon,
  PeopleIcon,
  TrashIcon,
} from "@/components/icons";
import { Input } from "@/components/input";
import { TableLayout } from "@/components/layouts/layouts";
import { ListRow } from "@/components/list-row";
import { LoadingState } from "@/components/loading-state";
import type { RowAction } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { Table, type TableColumn } from "@/components/table";
import { useConfirm } from "@/components/surface/surface-scope";
import { useActionSlot } from "@/hooks/use-action-slot";
import { copyToClipboard } from "@/lib/clipboard";
import { docsUrl } from "@/lib/docs";
import {
  applyCredentialToHost,
  deleteCredential,
  duplicateCredential,
  getCredentials,
  renameCredentialFolder,
  updateCredential,
} from "@/api/credentials-api";
import {
  MANAGE_REQUEST_EVENT,
  takeManageRequest,
} from "@/manage/manage-requests";
import { invokeAction } from "@/shell/action-registry";
import { ComponentSlot } from "@/shell/ActionSlot";
import { useShellController } from "@/shell/controller/ShellControllerProvider";
import { mapCredentials } from "@/sidebar/HostManagerData";
import { CredentialShareModal } from "@/features/classic-layout/sidebar/CredentialShareModal";
import { useUnsavedGuard } from "@/hosts/editor/HostEditPage";
import type { Credential, Host } from "@/types/ui-types";
import { CredentialForm } from "./CredentialForm";
import { useIsMobile } from "@/hooks/use-mobile";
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

  const reload = useCallback(async () => {
    try {
      setList(mapCredentials(await getCredentials()));
    } catch {
      toast.error(t("credentials.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void reload();
    const onChange = () => void reload();
    window.addEventListener("termix:credentials-changed", onChange);
    return () =>
      window.removeEventListener("termix:credentials-changed", onChange);
  }, [reload]);

  // Picks up "edit this credential" from anywhere, once the list is in.
  useEffect(() => {
    if (loading) return;
    const take = () => {
      const request = takeManageRequest<"credential">(
        (item) =>
          item.kind === "credential" ||
          (item.kind === "browse" && item.mode === "credentials"),
      );
      if (!request || request.kind !== "credential") return;
      const credential =
        list.find((item) => item.id === request.credentialId) ?? null;
      if (request.credentialId && !credential) return;
      const forHost = request.forHostId
        ? (hosts.list.find((host) => host.id === request.forHostId) ?? null)
        : null;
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
  const rows = useMemo(
    () =>
      filterCredentials(list, query).filter(
        (item) => folder === null || (item.folder ?? "") === folder,
      ),
    [list, query, folder],
  );
  const chosen = rows.filter((item) => selected.has(item.id) && !item.isShared);

  const remove = async (items: Credential[]) => {
    const ok = await confirm({
      title:
        items.length === 1
          ? t("credentials.deleteCredentialConfirm", { name: items[0].name })
          : t("credentials.deleteSelected", { count: items.length }),
      description: t("manage.cannotBeUndone"),
    });
    if (!ok) return;
    let failed = 0;
    for (const item of items) {
      try {
        await deleteCredential(Number(item.id));
      } catch {
        failed++;
      }
    }
    if (failed) toast.error(t("credentials.failedToDeleteCredential"));
    setSelected(new Set());
    window.dispatchEvent(new CustomEvent("termix:credentials-changed"));
  };

  const clone = async (item: Credential) => {
    try {
      await duplicateCredential(Number(item.id), {
        name: t("credentials.clonedCredentialName", { name: item.name }),
      });
      window.dispatchEvent(new CustomEvent("termix:credentials-changed"));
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
    window.dispatchEvent(new CustomEvent("termix:credentials-changed"));
  };

  const saveRename = async () => {
    if (!rename || !rename.value.trim()) return;
    try {
      await renameCredentialFolder(rename.from, rename.value.trim());
      if (folder === rename.from) setFolder(rename.value.trim());
      setRename(null);
      window.dispatchEvent(new CustomEvent("termix:credentials-changed"));
    } catch {
      toast.error(t("credentials.failedToRenameFolder"));
    }
  };

  const edit = (credential: Credential | null) =>
    setEditing({ credential, forHost: null, round: Date.now() });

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
    if (item.publicKey) {
      actions.push({
        id: "copy-public",
        label: t("credentials.copyPublicKey"),
        icon: <CopyIcon />,
        onSelect: () => {
          void copyToClipboard(item.publicKey ?? "").then((ok) => {
            if (ok) toast.success(t("hosts.publicKeyCopied"));
          });
        },
      });
      actions.push({
        id: "copy-deploy",
        label: t("credentials.copyDeployCommand"),
        icon: <TerminalIcon />,
        onSelect: () => {
          void copyToClipboard(deployKeyCommand(item.publicKey ?? "")).then(
            (ok) => {
              if (ok) toast.success(t("credentials.deployCommandCopied"));
            },
          );
        },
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
      sortValue: (item) => item.name.toLocaleLowerCase(),
      cell: (item) => (
        <div className="flex min-w-0 items-center gap-2">
          {item.type === "key" ? (
            <KeyIcon className="size-icon shrink-0" />
          ) : (
            <LockIcon className="size-icon shrink-0" />
          )}
          <span className="min-w-0 truncate">{item.name}</span>
          {item.tags.length > 0 && (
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
      sortValue: (item) => kindOf(item),
      cell: (item) => t(`credentials.kind.${kindOf(item)}`),
    },
    {
      id: "user",
      header: t("credentials.columnUser"),
      sortValue: (item) => item.username,
      cell: (item) => item.username || "-",
      mono: true,
    },
    {
      id: "used",
      header: t("credentials.columnUsedBy"),
      align: "end",
      sortValue: (item) => usedBy.get(item.id) ?? 0,
      cell: (item) =>
        t("credentials.hostCount", { count: usedBy.get(item.id) ?? 0 }),
    },
    {
      id: "folder",
      header: t("hostsPage.folder"),
      sortValue: (item) => item.folder ?? "",
      cell: (item) => item.folder || "-",
      dim: true,
    },
  ];

  if (editing) {
    return (
      <CredentialForm
        key={`${editing.credential?.id ?? "new"}:${editing.round}`}
        credential={editing.credential}
        forHost={editing.forHost}
        folders={folders}
        hosts={hosts.list}
        onDirtyChange={guard.setDirty}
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
          <div role="listbox" aria-label={t("hostsPage.folder")}>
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
                actions={[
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
          <Button variant="primary" onClick={() => edit(null)}>
            {t("credentials.addCredential")}
          </Button>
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
                  {t("hostsPage.move")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void remove(chosen)}>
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
              <DropdownMenuItem
                onSelect={() =>
                  window.open(
                    docsUrl("credentials"),
                    "_blank",
                    "noopener,noreferrer",
                  )
                }
              >
                {t("common.docs")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    >
      {(move || rename) && (
        <form
          className="flex items-end gap-2 p-2"
          onSubmit={(event) => {
            event.preventDefault();
            void (move ? saveMove() : saveRename());
          }}
        >
          <label className="flex flex-col gap-1 text-normal text-fg">
            {t(move ? "hostsPage.folder" : "credentials.renameFolder")}
            <Input
              autoFocus
              list="credential-folders"
              value={move ? move.value : (rename?.value ?? "")}
              onChange={(event) =>
                move
                  ? setMove({ ...move, value: event.target.value })
                  : setRename(
                      rename && { ...rename, value: event.target.value },
                    )
              }
            />
          </label>
          <datalist id="credential-folders">
            {folders.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <Button type="submit">{t("common.save")}</Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setMove(null);
              setRename(null);
            }}
          >
            {t("common.cancel")}
          </Button>
        </form>
      )}
      <Table
        columns={mobile ? columns.slice(0, 1) : columns}
        rows={rows}
        rowKey={(item) => item.id}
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
                query
                  ? "credentials.noMatch"
                  : "credentials.noCredentialsFound",
              )}
              hint={query ? undefined : t("credentials.emptyHint")}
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
