import { useSettings, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { Input } from "@/components/input";
import { Label } from "@/components/label";
import { PanelShell } from "@/components/panel-layout";
import { PanePrompt, useConfirm } from "@/components/surface/surface-scope";
import { ArrowLeftRight } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { toast } from "sonner";
import { getSSHHosts } from "./api/hosts";
import {
  browseSSHDirectory,
  changeSSHPermissions,
  createSSHFolder,
  deleteSSHItem,
  renameSSHItem,
} from "./api/ssh-file-operations-api";
import {
  addTransferRecent,
  transferToHost,
  type TransferProgressResponse,
} from "./api/transfer-api";
import { PermissionsDialog } from "./components/PermissionsDialog";
import { canBrowseFiles } from "./host-settings";
import type { SSHHost } from "./host-types";
import { waitForTransfer } from "./lib/file-jobs";
import {
  hasSameHostTransferConflict,
  joinRemotePath,
  normalizeRemoteDir,
} from "./sftp-transfer-utils";

import {
  ContextMenuButton,
  defaultRemotePane,
  RemotePane,
  type BrowserEntry,
  type ContextMenuState,
  type NameDialogState,
  type PaneId,
  type PermissionsTarget,
  type RemotePaneState,
} from "./TransferBrowserPane";
export function SftpTransferTab() {
  const confirmBeforeTrash =
    useSettings("user").values.confirmBeforeTrash !== false;
  const { t } = useTranslation();
  const [hosts, setHosts] = useState<SSHHost[]>([]);
  const [hostsLoading, setHostsLoading] = useState(false);
  const [sourcePane, setSourcePaneState] = useState(defaultRemotePane);
  const [destPane, setDestPaneState] = useState(defaultRemotePane);
  const [move, setMove] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [nameDialog, setNameDialog] = useState<NameDialogState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ContextMenuState | null>(
    null,
  );
  const [permissionsTarget, setPermissionsTarget] =
    useState<PermissionsTarget | null>(null);

  const setSourcePane = useCallback(
    (updater: (pane: RemotePaneState) => RemotePaneState) =>
      setSourcePaneState(updater),
    [],
  );
  const setDestPane = useCallback(
    (updater: (pane: RemotePaneState) => RemotePaneState) =>
      setDestPaneState(updater),
    [],
  );

  useEffect(() => {
    setHostsLoading(true);
    getSSHHosts()
      .then((data) => setHosts(data.filter((host) => canBrowseFiles(host))))
      .catch(() => setHosts([]))
      .finally(() => setHostsLoading(false));
  }, []);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", close);
    };
  }, [contextMenu]);

  const sourceSelectionCount = sourcePane.selectedPaths.size;

  const getPane = (paneId: PaneId): RemotePaneState =>
    paneId === "source" ? sourcePane : destPane;

  const getContextPaths = (menu: ContextMenuState): string[] => {
    if (!menu.entry) return [];
    const selectedPaths = getPane(menu.paneId).selectedPaths;
    if (selectedPaths.has(menu.entry.path) && selectedPaths.size > 0) {
      return [...selectedPaths];
    }
    return [menu.entry.path];
  };

  const getContextEntries = (menu: ContextMenuState): BrowserEntry[] => {
    const paths = new Set(getContextPaths(menu));
    return getPane(menu.paneId).entries.filter((entry) =>
      paths.has(entry.path),
    );
  };

  const refreshRemotePane = async (paneId: PaneId) => {
    const pane = getPane(paneId);
    const setPane = paneId === "source" ? setSourcePane : setDestPane;
    if (!pane.sessionId) return;
    setPane((current) => ({ ...current, loading: true, error: null }));
    const refreshed = await browseSSHDirectory(pane.sessionId, pane.path);
    if (refreshed.status !== "ok") {
      setPane((current) => ({
        ...current,
        loading: false,
        error: t("sftpTransfer.failedToRefresh"),
      }));
      return;
    }
    const base = normalizeRemoteDir(refreshed.path || pane.path);
    setPane((current) => ({
      ...current,
      path: base,
      entries: refreshed.files
        .filter((entry) => entry.name !== "." && entry.name !== "..")
        .map((entry) => ({
          ...entry,
          type: entry.type,
          modified: entry.modified,
          modifiedTimestamp: entry.modifiedTimestamp,
          path: joinRemotePath(base, entry.name),
        })),
      selectedPaths: new Set(),
      loading: false,
    }));
  };

  const openPaneContextMenu = (
    event: MouseEvent<HTMLDivElement>,
    paneId: PaneId,
  ) => {
    event.preventDefault();
    setContextMenu({ x: event.clientX, y: event.clientY, paneId });
  };

  const openEntryContextMenu = (
    event: MouseEvent<HTMLDivElement>,
    paneId: PaneId,
    entry: BrowserEntry,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    if (!getPane(paneId).selectedPaths.has(entry.path)) {
      const setPane = paneId === "source" ? setSourcePane : setDestPane;
      setPane((current) => ({
        ...current,
        selectedPaths: new Set([entry.path]),
      }));
    }
    setContextMenu({ x: event.clientX, y: event.clientY, paneId, entry });
  };

  const runTransfer = async ({
    paths,
    destinationPath,
    sourceSessionId,
    sourceHostId,
    destinationSessionId,
    destinationHostId,
    move: moveFiles,
    refreshTarget,
    sourceRefreshTarget,
  }: {
    paths: string[];
    destinationPath: string;
    sourceSessionId: string | null;
    sourceHostId: string;
    destinationSessionId: string | null;
    destinationHostId: string;
    move: boolean;
    refreshTarget?: PaneId;
    sourceRefreshTarget?: PaneId;
  }) => {
    if (!sourceSessionId || !destinationSessionId || paths.length === 0) {
      return;
    }
    const destDir = normalizeRemoteDir(destinationPath);
    if (
      sourceHostId === destinationHostId &&
      hasSameHostTransferConflict(paths, destDir)
    ) {
      toast.error(t("sftpTransfer.destinationInsideSource"));
      return;
    }

    let destTarget = destDir;
    if (paths.length === 1) {
      const sourceEntries =
        sourcePane.sessionId === sourceSessionId
          ? sourcePane.entries
          : destPane.sessionId === sourceSessionId
            ? destPane.entries
            : [];
      const entry = sourceEntries.find((e) => e.path === paths[0]);
      if (entry && entry.type === "file") {
        destTarget = joinRemotePath(destDir, entry.name);
      }
    }

    setTransferring(true);
    try {
      const { transferId } = await transferToHost(
        sourceSessionId,
        paths,
        destinationSessionId,
        destTarget,
        moveFiles,
        "auto",
      );
      const finalStatus: TransferProgressResponse =
        await waitForTransfer(transferId);

      if (
        finalStatus.status === "success" ||
        finalStatus.status === "partial"
      ) {
        void addTransferRecent(
          Number(sourceHostId),
          Number(destinationHostId),
          destDir,
          destDir,
        );
        if (refreshTarget) void refreshRemotePane(refreshTarget);
        if (moveFiles && sourceRefreshTarget) {
          void refreshRemotePane(sourceRefreshTarget);
        }
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("transfer.transferError"),
      );
    } finally {
      setTransferring(false);
    }
  };

  const transferSelection = async (
    paths = [...sourcePane.selectedPaths],
    destinationPath = destPane.path,
    sourceSessionId = sourcePane.sessionId,
    sourceHostId = sourcePane.hostId,
  ) => {
    await runTransfer({
      paths,
      destinationPath,
      sourceSessionId,
      sourceHostId,
      destinationSessionId: destPane.sessionId,
      destinationHostId: destPane.hostId,
      move,
      refreshTarget: "dest",
      sourceRefreshTarget: "source",
    });
  };

  const dragSourceRef = useRef<{
    paths: string[];
    hostId: string;
    sessionId: string;
    paneId: PaneId;
  }>({ paths: [], hostId: "", sessionId: "", paneId: "source" });

  const startRemoteDrag = (
    paneId: PaneId,
    paths: string[],
    pane: RemotePaneState,
  ) => {
    if (!pane.sessionId) return;
    setDragActive(true);
    dragSourceRef.current = {
      paths,
      hostId: pane.hostId,
      sessionId: pane.sessionId,
      paneId,
    };
  };

  const handleDestinationDrop = (destinationPath: string) => {
    if (!dragActive || transferring) return;
    setDragActive(false);
    const { paths, hostId, sessionId, paneId } = dragSourceRef.current;
    void runTransfer({
      paths,
      destinationPath,
      sourceSessionId: sessionId,
      sourceHostId: hostId,
      destinationSessionId: destPane.sessionId,
      destinationHostId: destPane.hostId,
      move,
      refreshTarget: "dest",
      sourceRefreshTarget: paneId,
    });
  };

  const handleCopyToTarget = async (menu: ContextMenuState) => {
    const paths = getContextPaths(menu);
    setContextMenu(null);
    if (paths.length === 0) return;

    if (menu.paneId === "source") {
      await runTransfer({
        paths,
        destinationPath: destPane.path,
        sourceSessionId: sourcePane.sessionId,
        sourceHostId: sourcePane.hostId,
        destinationSessionId: destPane.sessionId,
        destinationHostId: destPane.hostId,
        move: false,
        refreshTarget: "dest",
      });
      return;
    }

    await runTransfer({
      paths,
      destinationPath: sourcePane.path,
      sourceSessionId: destPane.sessionId,
      sourceHostId: destPane.hostId,
      destinationSessionId: sourcePane.sessionId,
      destinationHostId: sourcePane.hostId,
      move: false,
      refreshTarget: "source",
    });
  };

  const handleRefreshPane = async (paneId: PaneId) => {
    setContextMenu(null);
    await refreshRemotePane(paneId);
  };

  const handleNameDialogSubmit = async () => {
    if (!nameDialog) return;
    const value = nameDialog.value.trim();
    if (!value) return;

    const pane = getPane(nameDialog.paneId);
    if (!pane.sessionId) return;

    try {
      if (nameDialog.kind === "mkdir") {
        await createSSHFolder(pane.sessionId, pane.path, value);
        await refreshRemotePane(nameDialog.paneId);
        toast.success(t("sftpTransfer.folderCreated"));
      } else if (nameDialog.entry) {
        await renameSSHItem(pane.sessionId, nameDialog.entry.path, value);
        await refreshRemotePane(nameDialog.paneId);
        toast.success(t("sftpTransfer.itemRenamed"));
      }
      setNameDialog(null);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("sftpTransfer.actionFailed"),
      );
    }
  };

  const confirm = useConfirm();
  useEffect(() => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    void confirm({
      title: t("sftpTransfer.deleteSelectedItems"),
      description: t("sftpTransfer.deleteConfirm", {
        count: getContextEntries(target).length,
      }),
      confirmLabel: t("sftpTransfer.delete"),
    }).then((ok) => {
      if (ok) void handleDeleteConfirmed(target);
      else setDeleteTarget(null);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deleteTarget]);

  const handleDeleteConfirmed = async (target = deleteTarget) => {
    if (!target) return;
    const entries = getContextEntries(target);
    const paneId = target.paneId;
    setDeleteTarget(null);
    if (entries.length === 0) return;

    const pane = getPane(paneId);
    if (!pane.sessionId) return;

    try {
      for (const entry of entries) {
        await deleteSSHItem(
          pane.sessionId,
          entry.path,
          entry.type === "directory",
        );
      }
      await refreshRemotePane(paneId);
      toast.success(t("sftpTransfer.itemsDeleted", { count: entries.length }));
    } catch (error) {
      // Some items may already be gone, so show what is left.
      void refreshRemotePane(paneId);
      toast.error(
        error instanceof Error ? error.message : t("sftpTransfer.deleteFailed"),
      );
    }
  };

  const handlePermissionsSave = async (
    entry: BrowserEntry,
    permissions: string,
  ) => {
    if (!permissionsTarget) return;
    const pane = getPane(permissionsTarget.paneId);
    if (!pane.sessionId)
      throw new Error(t("sftpTransfer.noRemoteSessionConnected"));
    await changeSSHPermissions(pane.sessionId, entry.path, permissions);
    await refreshRemotePane(permissionsTarget.paneId);
    toast.success(t("sftpTransfer.permissionsUpdated"));
  };

  const canTransfer =
    sourcePane.selectedPaths.size > 0 &&
    !!sourcePane.sessionId &&
    !!destPane.sessionId &&
    !transferring;

  const contextEntries = contextMenu ? getContextEntries(contextMenu) : [];
  const contextPaths = contextMenu ? getContextPaths(contextMenu) : [];
  const singleContextEntry =
    contextEntries.length === 1 ? contextEntries[0] : contextMenu?.entry;
  const contextPane = contextMenu ? getPane(contextMenu.paneId) : null;
  const otherPane = contextMenu
    ? getPane(contextMenu.paneId === "source" ? "dest" : "source")
    : null;
  const canCopyContext =
    !!contextMenu?.entry &&
    contextPaths.length > 0 &&
    !transferring &&
    !!contextPane?.sessionId &&
    !!otherPane?.sessionId;
  const canMutateContextPane = !!contextPane?.sessionId;
  const permissionsDialogFile = permissionsTarget
    ? {
        ...permissionsTarget.entry,
        type:
          permissionsTarget.entry.type === "other"
            ? "file"
            : permissionsTarget.entry.type,
      }
    : null;

  return (
    <PanelShell
      icon={<ArrowLeftRight className="size-4" />}
      title={t("sftpTransfer.title")}
      status={
        hostsLoading
          ? t("sftpTransfer.loadingHosts")
          : t("sftpTransfer.itemsSelected", { count: sourceSelectionCount })
      }
      actions={
        <>
          <Label className="flex items-center gap-2 border border-border px-3 py-1.5 text-xs">
            <Checkbox
              checked={move}
              onCheckedChange={(checked) => setMove(checked === true)}
            />
            {t("sftpTransfer.move")}
          </Label>
          <Button
            variant="outline"
            className="h-8 rounded-none border-accent-brand/40 text-accent-brand hover:bg-accent-brand/10 hover:text-accent-brand dark:border-accent-brand/40 dark:bg-transparent dark:hover:bg-accent-brand/10"
            disabled={!canTransfer}
            onClick={() => void transferSelection()}
          >
            <ArrowLeftRight className="size-4" />
            {move ? t("sftpTransfer.move") : t("sftpTransfer.copy")}
          </Button>
        </>
      }
      scroll={false}
    >
      <p className="shrink-0 border-b border-border px-3 py-2 text-xs text-muted-foreground">
        {t("sftpTransfer.description")}
      </p>

      <main className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-border lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        <RemotePane
          title={t("sftpTransfer.sourceServer")}
          hosts={hosts}
          pane={sourcePane}
          setPane={setSourcePane}
          dragActive={false}
          onDragStart={(paths, pane) => startRemoteDrag("source", paths, pane)}
          onDragEnd={() => setDragActive(false)}
          onPaneContextMenu={(event) => openPaneContextMenu(event, "source")}
          onEntryContextMenu={(event, entry) =>
            openEntryContextMenu(event, "source", entry)
          }
          t={t}
        />
        <RemotePane
          title={t("sftpTransfer.destinationServer")}
          hosts={hosts}
          pane={destPane}
          setPane={setDestPane}
          dragActive={dragActive}
          onDragStart={(paths, pane) => startRemoteDrag("dest", paths, pane)}
          onDragEnd={() => setDragActive(false)}
          onDropPayload={handleDestinationDrop}
          onPaneContextMenu={(event) => openPaneContextMenu(event, "dest")}
          onEntryContextMenu={(event, entry) =>
            openEntryContextMenu(event, "dest", entry)
          }
          t={t}
        />
      </main>

      {contextMenu && (
        <div
          className="fixed z-50 min-w-48 border border-border bg-popover py-1 text-popover-foreground shadow-lg"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onContextMenu={(event) => event.preventDefault()}
        >
          {contextMenu.entry ? (
            <>
              <ContextMenuButton
                disabled={!canCopyContext}
                onClick={() => void handleCopyToTarget(contextMenu)}
              >
                {t("sftpTransfer.copyToTarget")}
              </ContextMenuButton>
              <ContextMenuButton
                disabled={contextEntries.length !== 1 || !canMutateContextPane}
                onClick={() => {
                  if (!singleContextEntry) return;
                  setContextMenu(null);
                  setNameDialog({
                    kind: "rename",
                    paneId: contextMenu.paneId,
                    entry: singleContextEntry,
                    value: singleContextEntry.name,
                  });
                }}
              >
                {t("sftpTransfer.rename")}
              </ContextMenuButton>
              <ContextMenuButton
                disabled={!canMutateContextPane || contextEntries.length === 0}
                onClick={() => {
                  if (confirmBeforeTrash) setDeleteTarget(contextMenu);
                  else void handleDeleteConfirmed(contextMenu);
                  setContextMenu(null);
                }}
              >
                {t("sftpTransfer.delete")}
              </ContextMenuButton>
              <ContextMenuButton
                disabled={contextEntries.length !== 1 || !canMutateContextPane}
                onClick={() => {
                  if (!singleContextEntry) return;
                  setContextMenu(null);
                  setPermissionsTarget({
                    paneId: contextMenu.paneId,
                    entry: singleContextEntry,
                  });
                }}
              >
                {t("sftpTransfer.editPermissions")}
              </ContextMenuButton>
            </>
          ) : (
            <>
              <ContextMenuButton
                disabled={!contextPane?.sessionId}
                onClick={() => void handleRefreshPane(contextMenu.paneId)}
              >
                {t("sftpTransfer.refresh")}
              </ContextMenuButton>
              <ContextMenuButton
                disabled={!canMutateContextPane}
                onClick={() => {
                  setNameDialog({
                    kind: "mkdir",
                    paneId: contextMenu.paneId,
                    value: "",
                  });
                  setContextMenu(null);
                }}
              >
                {t("sftpTransfer.createNewFolder")}
              </ContextMenuButton>
            </>
          )}
        </div>
      )}

      <PanePrompt
        open={!!nameDialog}
        title={
          nameDialog?.kind === "mkdir"
            ? t("sftpTransfer.createNewFolder")
            : t("sftpTransfer.rename")
        }
        onCancel={() => setNameDialog(null)}
        actions={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setNameDialog(null)}
            >
              {t("sftpTransfer.cancel")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="border-accent-brand/40 text-accent-brand hover:bg-accent-brand/10"
              onClick={() => void handleNameDialogSubmit()}
            >
              {t("sftpTransfer.save")}
            </Button>
          </>
        }
      >
        <Input
          autoFocus
          value={nameDialog?.value || ""}
          onChange={(event) =>
            setNameDialog((current) =>
              current ? { ...current, value: event.target.value } : current,
            )
          }
          onKeyDown={(event) => {
            if (event.key === "Enter") void handleNameDialogSubmit();
          }}
          className="h-8 text-xs"
        />
      </PanePrompt>

      <PermissionsDialog
        file={permissionsDialogFile}
        open={!!permissionsTarget}
        onOpenChange={(open) => !open && setPermissionsTarget(null)}
        onSave={handlePermissionsSave}
      />
    </PanelShell>
  );
}
