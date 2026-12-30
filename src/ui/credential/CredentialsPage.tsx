import { credentialsChanged } from "@/lib/change-events";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { TabProps } from "@/app-api";
import { AddButton, Button } from "@/components/button";
import { DocsLink } from "@/components/docs-link";

import {
  CopyIcon,
  DuplicateIcon,
  FileDirectoryIcon,
  TerminalIcon,
  PencilIcon,
  PeopleIcon,
  PlugIcon,
  ServerIcon,
  SyncIcon,
  TrashIcon,
} from "@/components/icons";
import { TableLayout } from "@/components/layouts/layouts";
import type { RowAction } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { Table } from "@/components/table";
import { useConfirm } from "@/components/surface/surface-hooks";
import { useActionSlot } from "@/hooks/use-action-slot";
import { copyToClipboard } from "@/lib/clipboard";
import {
  applyCredentialToHost,
  duplicateCredential,
} from "@/api/credentials-api";
import {
  MANAGE_REQUEST_EVENT,
  takeManageRequest,
} from "@/manage/manage-requests";
import { declareActionSlot, invokeAction } from "@/registry/action-registry";
import { ComponentSlot } from "@/shell/ActionSlot";
import { useShell } from "@/shell/controller/shell-context";
import { CredentialShareModal } from "@/credential/CredentialShareModal";
import { useUnsavedGuard } from "@/hosts/editor/use-unsaved-guard";
import type { Credential, Host } from "@/types/ui-types";
import { CredentialForm } from "./CredentialForm";
import { useCredentialColumns } from "./use-credential-columns";
import { FolderBand, type FolderChange } from "./FolderBand";
import {
  FolderList,
  MoreMenu,
  NoRows,
  SelectedMenu,
  TRASH_PAGE,
  ViewMenu,
} from "./CredentialsPageParts";
import { useCredentialList } from "./use-credential-list";
import { attentionOf } from "./credential-attention";
import { TestCredentialRow } from "./TestCredentialRow";
import { useIsMobile } from "@/hooks/use-mobile";
import { lazyPart } from "@/lib/lazy-part";
import { deleteCredentials } from "@/trash/delete";
import { KNOWN_HOSTS_PAGE } from "@/hosts/known-hosts/page-id";
import { deployKeyCommand, filterCredentials } from "./credential-columns";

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

const LoginChangePage = lazyPart(() =>
  import("./change/LoginChangePage").then((m) => m.LoginChangePage),
);

declareActionSlot({
  id: "credentials.pages",
  accepts: ["component"],
  fit: "content",
});

function useManageRequests({
  loading,
  list,
  hosts,
  onPage,
  onEdit,
}: {
  loading: boolean;
  list: Credential[];
  hosts: Host[];
  onPage: (pageId: string) => void;
  onEdit: (credential: Credential | null, forHost: Host | null) => void;
}) {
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
        onPage(request.pageId);
        return;
      }
      if (!request || request.kind !== "credential") return;
      const credential =
        list.find((item) => item.id === request.credentialId) ?? null;
      if (request.credentialId && !credential) return;
      const forHost = request.forHostId
        ? (hosts.find((host) => host.id === request.forHostId) ?? null)
        : null;
      onEdit(credential, forHost);
    };
    take();
    window.addEventListener(MANAGE_REQUEST_EVENT, take);
    return () => window.removeEventListener(MANAGE_REQUEST_EVENT, take);
  }, [loading, list, hosts, onPage, onEdit]);
}

/** All credentials in a table, with add and edit on the short form. */
export function CredentialsPage({ tab }: Partial<TabProps>) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const hosts = useShell((shell) => shell.hosts);
  const tabs = useShell((shell) => ({ open: shell.tabs.open }));
  const confirm = useConfirm();
  const guard = useUnsavedGuard(tab?.id ?? "credentials");
  const { list, loading, failed, health, reload } = useCredentialList();
  const [query, setQuery] = useState("");
  const [pickedFolder, setFolder] = useState<string | null>(null);
  const [group, setGroup] = useState(
    () => localStorage.getItem("termix.credentials.group") === "1",
  );
  const [selected, setSelected] = useState(new Set<string>());
  const [onlyAttention, setOnlyAttention] = useState(false);
  const [testing, setTesting] = useState<Credential | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [share, setShare] = useState<Credential | null>(null);
  const [change, setChange] = useState<FolderChange | null>(null);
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

  const openPageById = useCallback((id: string) => {
    setEditing(null);
    setLoginChange(null);
    setPageId(id);
  }, []);
  const openForm = useCallback(
    (credential: Credential | null, forHost: Host | null) => {
      setPageId(null);
      setLoginChange(null);
      setEditing({ credential, forHost, round: Date.now() });
    },
    [],
  );
  useManageRequests({
    loading,
    list,
    hosts: hosts.list,
    onPage: openPageById,
    onEdit: openForm,
  });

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
  // A folder goes with its last credential.
  const folder = folders.find((name) => name === pickedFolder) ?? null;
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
          onSelect: () =>
            setChange({ ids: [item.id], folder: item.folder ?? "" }),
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

  const columns = useCredentialColumns(usedBy, attention);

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
          <FolderList
            list={list}
            folders={folders}
            folder={folder}
            onFolder={setFolder}
            onRename={(name) => setChange({ from: name })}
          />
        )
      }
      actions={
        <>
          <AddButton
            variant="primary"
            label={t("credentials.addCredential")}
            onClick={() => edit(null)}
          />
          <MoreMenu pages={pages} onOpen={setPageId} />
          <SelectedMenu
            count={chosen.length}
            onMove={() =>
              setChange({ ids: chosen.map((item) => item.id), folder: "" })
            }
            onDelete={() => void remove(chosen)}
          />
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
          <ViewMenu group={group} onGroup={setGroup} />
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
          change && (
            <FolderBand
              key={"from" in change ? change.from : change.ids.join()}
              change={change}
              folders={folders}
              onRenamed={(from, to) => {
                if (folder === from) setFolder(to);
              }}
              onClose={() => setChange(null)}
            />
          )
        )
      }
    >
      <Table
        columns={columns}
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
          <NoRows
            loading={loading}
            failed={failed}
            onlyAttention={onlyAttention}
            query={query}
            onAdd={() => edit(null)}
            onRetry={() => void reload()}
          />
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
