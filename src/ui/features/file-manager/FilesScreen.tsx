import { WakeButton } from "@/features/wake-on-lan/WakeButton";
import { CheckButton } from "@/hosts/check/CheckButton";
import { shareAllows } from "@/hosts/editor/host-permissions";
import { useIsMobile } from "@/hooks/use-mobile";
import { lazy, Suspense, useEffect, useState } from "react";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { connectionTarget } from "@/components/connection/connection-status";
import { ToolbarSelect } from "@/components/panel-layout";
import { useFileDocuments } from "./useFileDocuments";
import { FileDocument } from "./components/FileDocument";
import { useFileSearch, type SearchScope } from "./hooks/useFileSearch";
import { resolveFilePreviewKind } from "./file-preview-preload";
import { getFileProperties } from "./api/properties-api";
import type { TaskEvent } from "./api/tasks-api";
import type { LinkRequest } from "./components/LinkDialog";
import type { FileItem } from "./host-types";
import { LoadingState } from "@/components/loading-state";
import { Button } from "@/components/button";
import { ArrowLeftIcon, XIcon } from "@/components/icons";
import { ActionRow, Pane } from "@/components/pane";
import { cn } from "@/lib/utils";
import { ConnectionLogProvider } from "@/components/connection/ConnectionLogContext";
import { PassphraseDialog } from "@/ssh/dialogs/PassphraseDialog";

import { ConnectVerifyPrompt } from "@/auth/StepUpPrompt";
import { AskUsernamePrompt } from "./AskUsernamePrompt";
import { FileManagerContextMenu } from "./FileManagerContextMenu.tsx";
import { FileManagerDialogs } from "./FileManagerDialogs.tsx";
import { FileManagerGrid } from "./FileManagerGrid.tsx";
import { useThumbnails } from "./use-thumbnails";
import { FileManagerSidebar } from "./FileManagerSidebar.tsx";
import { FileManagerToolbar } from "./FileManagerToolbar.tsx";
import { FileManagerTrashDialog } from "./FileManagerTrashDialog.tsx";
import { LocalFilePane } from "./LocalFilePane.tsx";
import { SplitHandle } from "@/components/split-handle";
import { TransferToHostDialog } from "./components/TransferToHostDialog.tsx";
import { WindowManager } from "./components/WindowManager.tsx";
import { mountForPath } from "./disk-info";
import type { FileManagerProps } from "./file-manager-types.ts";
import { fileProtocol, filesSessionId } from "./host-settings";
import { rememberUsername, setAskedUsername } from "./lib/ask-username";
import { setEditLocked } from "./lib/edit-lock";
import { invalidateCachedFileList } from "./lib/file-list-request-cache";
import {
  setPreferredProtocol,
  usePreferredProtocol,
  type FileProtocol,
} from "./lib/file-protocol";
import { canOpenInExternalEditor } from "./lib/local-files";
import { useFilesArchive } from "./useFilesArchive";
import { useFilesBookmarks } from "./useFilesBookmarks";
import { useFilesClipboard } from "./useFilesClipboard";
import { useFilesConflicts } from "./useFilesConflicts";
import { useFilesDelete } from "./useFilesDelete";
import { useFilesDesktopDrag } from "./useFilesDesktopDrag";
import { useFilesDirectory } from "./useFilesDirectory";
import { useFilesEdit } from "./useFilesEdit";
import { useFilesLogin } from "./useFilesLogin";
import { useFilesOpenFiles } from "./useFilesOpenFiles";
import { useFilesSession } from "./useFilesSession";
import { useFilesState } from "./useFilesState";
import { useFilesTransfers } from "./useFilesTransfers";
import { useFilesWindows } from "./useFilesWindows";
import { useFilesPaneLink } from "./useFilesPaneLink";
const SearchResults = lazy(() => import("./components/SearchResults"));
const UnfinishedUploads = lazy(() => import("./components/UnfinishedUploads"));
const FollowView = lazy(() => import("./components/FollowView"));
const HexView = lazy(() => import("./components/HexView"));
const LinkDialog = lazy(() => import("./components/LinkDialog"));

const LOCAL_PANE_MIN_WIDTH = 300;
const SIDEBAR_MIN_WIDTH = 160;
function FileManagerContent(props: FileManagerProps) {
  const mobile = useIsMobile();
  // Retry after a drop keeps the connection screen up until it settles.
  const [retryingDrop, setRetryingDrop] = useState(false);
  const [unfinishedOpen, setUnfinishedOpen] = useState(false);
  const stateActions = useFilesState(props);
  const sessionActions = useFilesSession(stateActions);
  const directoryActions = useFilesDirectory(stateActions, sessionActions);
  const desktopDragActions = useFilesDesktopDrag(stateActions);
  const conflictsActions = useFilesConflicts(stateActions);
  const transfersActions = useFilesTransfers(
    conflictsActions,
    stateActions,
    sessionActions,
    directoryActions,
    desktopDragActions,
  );
  const clipboardActions = useFilesClipboard(
    stateActions,
    directoryActions,
    sessionActions,
    conflictsActions,
  );
  const deleteActions = useFilesDelete(
    stateActions,
    sessionActions,
    directoryActions,
    transfersActions,
  );
  const editActions = useFilesEdit(
    stateActions,
    directoryActions,
    sessionActions,
  );
  const windowsActions = useFilesWindows(
    stateActions,
    editActions,
    desktopDragActions,
  );
  const archiveActions = useFilesArchive(
    stateActions,
    sessionActions,
    directoryActions,
  );
  const loginActions = useFilesLogin(stateActions, sessionActions);
  const bookmarksActions = useFilesBookmarks(stateActions);
  const { documents, active, view, showDocument, closeDocument, dirty } =
    useFileDocuments(props.tabId);
  const openFilesActions = useFilesOpenFiles(
    stateActions,
    bookmarksActions,
    directoryActions,
    sessionActions,
    showDocument,
  );
  const {
    currentHost,
    t,
    totpRequired,
    browserSignInRequired,
    showAuthDialog,
    askFactor,
    setAskFactor,
    showPassphraseDialog,
    sshSessionId,
    isReconnecting,
    isLoading,
    hostKeyChanged,
    setHostKeyChanged,
    hasConnectionError,
    paneRootRef,
    editLocked,
    currentPath,
    navIndex,
    navHistory,
    selectedFiles,
    searchQuery,
    setSearchQuery,
    searchScope,
    setSearchScope,
    viewMode,
    setViewMode,
    density,
    setDensity,
    sortBy,
    setSortBy,
    sortOrder,
    setSortOrder,
    setMobileSidebarOpen,
    isFtp,
    protocolOptions,
    protocol,
    localPaneAvailable,
    localPaneOpen,
    toggleLocalPane,
    sidebarOpen,
    toggleSidebar,
    compact,
    panesRowRef,
    mobileSidebarOpen,
    sidebarSize,
    sidebarRefreshTrigger,
    setTrashOpen,
    diskInfo,
    localPaneSize,
    localPanePath,
    localPaneRefreshToken,
    listError,
    deletingPaths,
    isVisible,
    directoryPrefetchRef,
    setSelection,
    editingFile,
    clipboard,
    createIntent,
    contextMenu,
    setContextMenu,
    trashOpen,
    transferDialogOpen,
    setTransferDialogOpen,
    transferFiles,
    transferMove,
    compressDialogFiles,
    setCompressDialogFiles,
    totpPrompt,
    browserSignInUrl,
    browserSignInCode,
    browserSignInLabel,
    authDialogReason,
    permissionsDialogFile,
    setPermissionsDialogFile,
    sudoDialogOpen,
    setSudoDialogOpen,
    setPendingSudoOperation,
    askingUsername,
    setAskingUsername,
    setHasConnectionError,
  } = stateActions;
  const { connectRetry, lastConnectionError, initializeSSHConnection } =
    sessionActions;
  const {
    goBack,
    goForward,
    goUp,
    navigateTo,
    handleRefreshDirectory,
    filteredFiles,
    dirSizes,
  } = directoryActions;
  const { handleDeleteFiles, dismissSudo, handleSudoPasswordSubmit } =
    deleteActions;
  const {
    handleCopyFiles,
    handleSidebarItemContextMenu,
    handleContextMenu,
    handleCutFiles,
    handlePasteFiles,
    handleUndo,
    handleFileDrop,
    handleCopyPath,
    handleCopyFolderLink,
    handleOpenTransferDialog,
    handleTransferConfirm,
  } = clipboardActions;
  const {
    handleFilesDropped,
    continueUpload,
    dragHandlers,
    handleRemoteItemsDroppedToLocal,
    handleLocalFilesDrop,
    handleItemsDropped,
    handleDownloadSelection,
  } = transfersActions;
  const {
    handleCreateNewFolder,
    handleCreateNewFile,
    handleRenameConfirm,
    handleStartEdit,
    handleCancelEdit,
    handleConfirmCreate,
    handleCancelCreate,
    handleRenameFile,
    handleSavePermissions,
    handleOpenPermissionsDialog,
  } = editActions;
  const {
    handleSidebarFileOpen,
    handleFileOpen,
    prefetchFileIntent,
    handleOpenExternally,
  } = openFilesActions;
  const {
    handleFileDiff,
    handleDragToDesktop,
    handleOpenTerminal,
    handleRunExecutable,
    handleOpenProperties,
  } = windowsActions;
  const { nativeDrag, handleFileDragStart, handleFileDragEnd } =
    desktopDragActions;
  const { handlePinFile, handleUnpinFile, handleAddShortcut, isPinnedFile } =
    bookmarksActions;
  const { handleExtractArchive, handleOpenCompressDialog, handleCompress } =
    archiveActions;
  const {
    handlePassphraseSubmit,
    handlePassphraseCancel,
    handleTotpSubmit,
    handleTotpCancel,
    handleBrowserSignInContinue,
    handleBrowserSignInCancel,
    handleBrowserSignInOpenUrl,
    handleAuthDialogSubmit,
    handleAuthDialogCancel,
  } = loginActions;
  const { nameConflict, resolveConflict } = conflictsActions;
  useFilesPaneLink(props.link, {
    hostId: currentHost?.id,
    sessionId: sshSessionId,
    isFtp,
    path: currentPath,
    selected: selectedFiles,
    uploadLocal: handleLocalFilesDrop,
    downloadToLocal: handleRemoteItemsDroppedToLocal,
  });

  const [linkRequest, setLinkRequest] = useState<LinkRequest | null>(null);
  // Links and owners need a connection that runs on the host, not Windows.
  const hostTools = !isFtp && !/^\/[A-Za-z]:/.test(currentPath);
  // A share below these levels is refused by the server, so don't offer it.
  const canSearch = !!currentHost && shareAllows(currentHost, "view");
  const canChange = !!currentHost && shareAllows(currentHost, "edit");
  const createLinkTo = (file?: FileItem) =>
    setLinkRequest({
      folder: currentPath,
      target: file?.path ?? "",
      name: file ? `${file.name}-link` : "",
    });

  const search = useFileSearch(sshSessionId, currentPath, searchScope);
  const thumbnails = useThumbnails({
    sessionId: sshSessionId,
    host: currentHost,
    protocol,
    isVisible,
    isLoading,
  });
  const clearSearch = search.clear;
  useEffect(() => {
    if (!searchQuery) clearSearch();
  }, [searchQuery, clearSearch]);

  const changeSearchScope = (scope: SearchScope) => {
    setSearchScope(scope);
    if (scope === "folder") clearSearch();
    else if (searchQuery) search.start(searchQuery, scope);
  };

  const showSearchFolder = (folder: string) => {
    setSearchQuery("");
    clearSearch();
    navigateTo(folder);
  };

  const openSearchResult = async (result: TaskEvent) => {
    const path = result.path ?? "";
    if (result.kind === "directory") return showSearchFolder(path);
    const file: FileItem = {
      name: path.slice(path.lastIndexOf("/") + 1),
      path,
      type: result.kind === "link" ? "link" : "file",
    };
    // The size decides whether a big file is asked about first.
    if (file.type === "file" && !isFtp && sshSessionId) {
      file.size = await getFileProperties(sshSessionId, path).then(
        (found) => found.size,
        () => undefined,
      );
    }
    await handleFileOpen(file, result.line ? { line: result.line } : undefined);
  };

  const canFollow =
    canSearch &&
    !!active &&
    ["code", "text", "markdown", "unknown"].includes(
      resolveFilePreviewKind(active.name),
    );

  if (!currentHost) {
    return (
      <div className="h-full flex items-center justify-center">
        <div className="text-center">
          <p className="text-title text-fg-dim mb-4">
            {t("fileManager.selectHostToStart")}
          </p>
        </div>
      </div>
    );
  }

  // No session yet: the connection screen stays up through failures and
  // retries, instead of falling through to an empty file tree. A login
  // prompt still gets the main view, which draws it.
  const awaitingPrompt =
    totpRequired ||
    browserSignInRequired ||
    showAuthDialog ||
    askFactor ||
    askingUsername ||
    showPassphraseDialog;
  if (currentHost && !sshSessionId && !awaitingPrompt) {
    return (
      <div className="h-full w-full flex flex-col relative">
        <ConnectionScreen
          status={
            isReconnecting || isLoading
              ? "connecting"
              : hostKeyChanged
                ? "error"
                : connectRetry.status
          }
          host={currentHost.name || currentHost.ip}
          message={t("fileManager.connecting")}
          detail={connectionTarget(currentHost)}
          errorDetail={lastConnectionError}
          attempt={hostKeyChanged ? 0 : connectRetry.attempt}
          maxAttempts={connectRetry.maxAttempts}
          nextRetryInMs={hostKeyChanged ? null : connectRetry.nextRetryInMs}
          onManualRetry={() => {
            if (hostKeyChanged) {
              setHostKeyChanged(false);
              connectRetry.reset();
            }
            connectRetry.retryNow();
          }}
          onEditHost={props.onEditHost}
          onOpenTerminal={
            props.onOpenTerminalTab && (() => props.onOpenTerminalTab?.(""))
          }
          noAnswerAction={
            !hostKeyChanged &&
            !!currentHost.id && <WakeButton hostId={currentHost.id} />
          }
          checkAction={
            <CheckButton hostId={currentHost.id} hidden={hostKeyChanged} />
          }
        />
      </div>
    );
  }

  // The session dropped: the same screen covers the stale list until it is
  // back, retrying on its own first.
  const dropped =
    !!sshSessionId && (isReconnecting || hasConnectionError || retryingDrop);

  const openFiles = documents.length > 0 && (
    <ToolbarSelect
      value={active?.path ?? ""}
      label={t("fileManager.openFiles")}
      className="min-w-short-field shrink"
      onChange={(path) =>
        void showDocument(documents.find((file) => file.path === path) ?? null)
      }
      options={[
        { value: "", label: t("fileManager.openFiles") },
        ...documents.map((file) => ({
          value: file.path,
          label: file.path,
        })),
      ]}
    />
  );

  return (
    <div
      ref={paneRootRef}
      className="h-full flex flex-col relative overflow-hidden isolate"
    >
      {active && (
        <ActionRow
          className="max-sm:h-auto max-sm:min-h-action-row max-sm:flex-wrap max-sm:py-1"
          end={
            <>
              {openFiles}
              <Button
                size="icon"
                variant="ghost"
                aria-label={t("common.close")}
                onClick={() => void closeDocument()}
              >
                <XIcon />
              </Button>
            </>
          }
        >
          <Button onClick={() => void showDocument(null)}>
            <ArrowLeftIcon />
            {t("common.back")}
          </Button>
          {canFollow && (
            <Button
              aria-pressed={!!view.follow}
              onClick={() =>
                void showDocument(active, { follow: !view.follow })
              }
            >
              {view.follow
                ? t("fileManager.follow.stopFollowing")
                : t("fileManager.follow.follow")}
            </Button>
          )}
          <span
            className="min-w-0 truncate font-mono text-small"
            title={active.path}
          >
            {active.path}
          </span>
        </ActionRow>
      )}
      {active && sshSessionId ? (
        <Pane edge="top" className="flex-1 overflow-hidden">
          {view.follow ? (
            <Suspense fallback={<LoadingState />}>
              <FollowView
                key={active.path}
                path={active.path}
                sessionId={sshSessionId}
              />
            </Suspense>
          ) : view.hex ? (
            <Suspense fallback={<LoadingState />}>
              <HexView
                key={active.path}
                path={active.path}
                sessionId={sshSessionId}
                canFind={canSearch}
              />
            </Suspense>
          ) : (
            <FileDocument
              key={active.path}
              file={active}
              line={view.line}
              lineNonce={view.nonce}
              sshHost={currentHost}
              sshSessionId={sshSessionId}
              onFileNotFound={bookmarksActions.handleFileNotFound}
              onTooLarge={() => void showDocument(active, { hex: true })}
              onDirtyChange={(value) => {
                dirty.current = value;
              }}
              onClose={() => void closeDocument()}
            />
          )}
        </Pane>
      ) : (
        <div
          data-layout="table"
          className="flex flex-1 min-h-0 min-w-0 flex-col"
        >
          <FileManagerToolbar
            t={t}
            editLocked={editLocked}
            onToggleEditLock={() => setEditLocked(currentHost?.id, !editLocked)}
            currentPath={currentPath}
            navIndex={navIndex}
            navHistoryLength={navHistory.length}
            isLoading={isLoading}
            sshSessionId={sshSessionId}
            selectedFiles={selectedFiles}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            searchScope={searchScope}
            setSearchScope={canSearch ? changeSearchScope : undefined}
            onSearch={() => search.start(searchQuery)}
            canSearchContents={!isFtp}
            viewMode={viewMode}
            setViewMode={setViewMode}
            density={density}
            setDensity={setDensity}
            sortBy={sortBy}
            setSortBy={setSortBy}
            sortOrder={sortOrder}
            setSortOrder={setSortOrder}
            setMobileSidebarOpen={setMobileSidebarOpen}
            goBack={goBack}
            goForward={goForward}
            goUp={goUp}
            navigateTo={navigateTo}
            handleRefreshDirectory={handleRefreshDirectory}
            handleDeleteFiles={handleDeleteFiles}
            handleCopyFiles={isFtp ? undefined : handleCopyFiles}
            openFiles={openFiles}
            protocolSwitch={
              protocolOptions.length > 1 && protocol ? (
                <ToolbarSelect<FileProtocol>
                  value={protocol}
                  onChange={(next) =>
                    setPreferredProtocol(currentHost?.id, next)
                  }
                  label={t("fileManager.protocol")}
                  options={protocolOptions.map((value) => ({
                    value,
                    label: t(`fileManager.protocols.${value}`),
                  }))}
                />
              ) : undefined
            }
            onOpenUnfinished={
              isFtp || !sshSessionId ? undefined : () => setUnfinishedOpen(true)
            }
            handleFilesDropped={handleFilesDropped}
            handleCreateNewFolder={handleCreateNewFolder}
            handleCreateNewFile={handleCreateNewFile}
            showLocalPaneToggle={localPaneAvailable}
            localPaneOpen={localPaneAvailable && localPaneOpen}
            onToggleLocalPane={toggleLocalPane}
            onToggleSidebar={toggleSidebar}
            compact={compact}
          />

          <Pane
            edge="top"
            ref={panesRowRef}
            className="flex-1 flex min-h-0 relative"
            {...dragHandlers}
          >
            {/* Mobile sidebar backdrop */}
            {mobileSidebarOpen && (
              <div
                className="fixed inset-0 z-20 md:hidden"
                onClick={() => setMobileSidebarOpen(false)}
              />
            )}

            {/* Sidebar: fixed overlay on mobile, static on desktop */}
            <div
              className={cn(
                "flex-shrink-0 h-full flex flex-col",
                mobileSidebarOpen
                  ? "fixed inset-s-0 top-0 bottom-0 w-sidebar z-30 flex"
                  : sidebarOpen
                    ? "hidden md:flex"
                    : "hidden",
              )}
              style={
                mobileSidebarOpen
                  ? undefined
                  : { width: sidebarSize.width, minWidth: SIDEBAR_MIN_WIDTH }
              }
            >
              <Pane className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <FileManagerSidebar
                  density={density}
                  currentHost={currentHost}
                  currentPath={currentPath}
                  onPathChange={(path) => {
                    navigateTo(path);
                    setMobileSidebarOpen(false);
                  }}
                  onFileOpen={(item) => {
                    setMobileSidebarOpen(false);
                    void handleSidebarFileOpen(item);
                  }}
                  onItemContextMenu={handleSidebarItemContextMenu}
                  onTogglePin={(item, pinned) => {
                    const file = {
                      name: item.name,
                      path: item.path,
                      type: "file" as const,
                    };
                    return pinned ? handleUnpinFile(file) : handlePinFile(file);
                  }}
                  sshSessionId={sshSessionId ?? undefined}
                  refreshTrigger={sidebarRefreshTrigger}
                  onOpenTrash={
                    isFtp
                      ? undefined
                      : () => {
                          setMobileSidebarOpen(false);
                          setTrashOpen(true);
                        }
                  }
                  diskInfo={diskInfo ?? undefined}
                />
              </Pane>
            </div>
            {sidebarOpen && !mobileSidebarOpen && (
              <div className="relative hidden w-0 shrink-0 md:block">
                <SplitHandle
                  label={t("fileManager.resizeSidebar")}
                  onResize={sidebarSize.resize}
                  onDoubleClick={sidebarSize.resetWidth}
                  onResizeEnd={sidebarSize.finishResize}
                />
              </div>
            )}

            {localPaneAvailable && localPaneOpen && (
              <>
                <Pane
                  edge={sidebarOpen ? "start" : "none"}
                  className="hidden md:flex flex-shrink-0 relative overflow-hidden min-h-0 flex-col"
                  style={{
                    width: localPaneSize.width,
                    minWidth: LOCAL_PANE_MIN_WIDTH,
                    maxWidth: "65%",
                  }}
                >
                  <LocalFilePane
                    onPathChange={(path) => {
                      localPanePath.current = path;
                    }}
                    refreshToken={localPaneRefreshToken}
                    onClose={toggleLocalPane}
                    onRemoteItemsDropped={handleRemoteItemsDroppedToLocal}
                    onUploadToRemote={handleLocalFilesDrop}
                  />
                </Pane>
                <div className="relative hidden w-0 shrink-0 md:block">
                  <SplitHandle
                    label={t("fileManager.resizeLocalPane")}
                    onResize={localPaneSize.resize}
                    onDoubleClick={localPaneSize.resetWidth}
                    onResizeEnd={localPaneSize.finishResize}
                  />
                </div>
              </>
            )}

            <Pane
              edge={sidebarOpen || localPaneOpen ? "start" : "none"}
              className="flex-1 basis-0 relative overflow-hidden min-h-0 flex flex-col"
            >
              <div className="flex-1 relative min-h-0 h-full">
                {search.run ? (
                  <Suspense fallback={<LoadingState />}>
                    <SearchResults
                      run={search.run}
                      onStop={search.stop}
                      onClose={() => {
                        setSearchQuery("");
                        clearSearch();
                      }}
                      onOpen={(result) => void openSearchResult(result)}
                      onShowFolder={showSearchFolder}
                    />
                  </Suspense>
                ) : (
                  <FileManagerGrid
                    files={filteredFiles}
                    thumbnails={thumbnails}
                    availableSpace={
                      mountForPath(diskInfo?.filesystems ?? [], currentPath)
                        ?.availableHuman
                    }
                    searchQuery={searchScope === "folder" ? searchQuery : ""}
                    isLoading={isLoading}
                    listError={listError}
                    selectedFiles={selectedFiles}
                    deletingPaths={deletingPaths}
                    onFileOpen={handleFileOpen}
                    onFileIntent={prefetchFileIntent}
                    onDirectoryHover={(file) =>
                      isVisible &&
                      directoryPrefetchRef.current?.hover(file.path)
                    }
                    onDirectoryLeave={(file) =>
                      directoryPrefetchRef.current?.cancelIntent(file.path)
                    }
                    onSelectionChange={setSelection}
                    onRefresh={handleRefreshDirectory}
                    onUpload={handleFilesDropped}
                    onUploadItems={handleItemsDropped}
                    onLocalFilesDrop={
                      localPaneAvailable || props.link
                        ? handleLocalFilesDrop
                        : undefined
                    }
                    parentPath={
                      currentPath === "/"
                        ? null
                        : currentPath.substring(
                            0,
                            currentPath.lastIndexOf("/"),
                          ) || "/"
                    }
                    onNavigateUp={goUp}
                    sortBy={sortBy}
                    sortOrder={sortOrder}
                    onSortChange={(field) => {
                      if (field === sortBy) {
                        setSortOrder(sortOrder === "asc" ? "desc" : "asc");
                      } else {
                        setSortBy(field);
                        setSortOrder("asc");
                      }
                    }}
                    onDownload={handleDownloadSelection}
                    onContextMenu={handleContextMenu}
                    viewMode={mobile ? "list" : viewMode}
                    density={density}
                    onRename={handleRenameConfirm}
                    editingFile={editingFile}
                    onStartEdit={handleStartEdit}
                    onCancelEdit={handleCancelEdit}
                    onDelete={handleDeleteFiles}
                    onCopy={isFtp ? undefined : handleCopyFiles}
                    onCut={handleCutFiles}
                    onPaste={handlePasteFiles}
                    onUndo={handleUndo}
                    hasClipboard={!!clipboard}
                    sessionId={isFtp ? undefined : (sshSessionId ?? undefined)}
                    onPaneDrop={
                      isFtp
                        ? undefined
                        : (props.link?.onDropFromPane ??
                          clipboardActions.handlePaneDrop)
                    }
                    onFileDrop={handleFileDrop}
                    onFileDiff={handleFileDiff}
                    onSystemPrefetch={nativeDrag.prefetch}
                    dirSizes={dirSizes}
                    onSystemDragStart={handleFileDragStart}
                    onSystemDragEnd={handleFileDragEnd}
                    createIntent={createIntent}
                    onConfirmCreate={handleConfirmCreate}
                    onCancelCreate={handleCancelCreate}
                    onNewFile={handleCreateNewFile}
                    onNewFolder={handleCreateNewFolder}
                  />
                )}

                <FileManagerContextMenu
                  x={contextMenu.x}
                  y={contextMenu.y}
                  files={contextMenu.files}
                  isVisible={contextMenu.isVisible}
                  onClose={() =>
                    setContextMenu((prev) => ({ ...prev, isVisible: false }))
                  }
                  onDownload={handleDownloadSelection}
                  canDownloadFolders={!isFtp}
                  downloadFoldersToLocalPane={localPaneAvailable}
                  onPreview={handleFileOpen}
                  onFollow={
                    canSearch
                      ? (file) => void handleFileOpen(file, { follow: true })
                      : undefined
                  }
                  onOpenHex={(file) => void handleFileOpen(file, { hex: true })}
                  onChangePermissions={
                    isFtp ? undefined : handleOpenPermissionsDialog
                  }
                  onCreateLink={
                    hostTools && canChange ? createLinkTo : undefined
                  }
                  onEditLink={
                    hostTools && canChange
                      ? (file) => setLinkRequest({ path: file.path })
                      : undefined
                  }
                  onOpenExternally={
                    canOpenInExternalEditor() ? handleOpenExternally : undefined
                  }
                  onRename={handleRenameFile}
                  onCopy={isFtp ? undefined : handleCopyFiles}
                  onCut={handleCutFiles}
                  onPaste={handlePasteFiles}
                  onDelete={handleDeleteFiles}
                  onUpload={() => {
                    const input = document.createElement("input");
                    input.type = "file";
                    input.multiple = true;
                    input.onchange = (e) => {
                      const files = (e.target as HTMLInputElement).files;
                      if (files) handleFilesDropped(files);
                    };
                    input.click();
                  }}
                  onNewFolder={handleCreateNewFolder}
                  onNewFile={handleCreateNewFile}
                  onRefresh={handleRefreshDirectory}
                  hasClipboard={!!clipboard}
                  onDragToDesktop={() => handleDragToDesktop(contextMenu.files)}
                  onOpenTerminal={
                    isFtp ? undefined : (path) => handleOpenTerminal(path)
                  }
                  onRunExecutable={
                    isFtp ? undefined : (file) => handleRunExecutable(file)
                  }
                  onPinFile={handlePinFile}
                  onUnpinFile={handleUnpinFile}
                  onAddShortcut={handleAddShortcut}
                  isPinned={isPinnedFile}
                  currentPath={currentPath}
                  onProperties={isFtp ? undefined : handleOpenProperties}
                  onExtractArchive={isFtp ? undefined : handleExtractArchive}
                  onCompress={isFtp ? undefined : handleOpenCompressDialog}
                  onCopyPath={handleCopyPath}
                  onCopyFolderLink={handleCopyFolderLink}
                  onTransferToHost={
                    isFtp ? undefined : handleOpenTransferDialog
                  }
                  peer={isFtp ? undefined : props.link}
                />
              </div>
            </Pane>
          </Pane>

          {unfinishedOpen && sshSessionId && (
            <Suspense fallback={null}>
              <UnfinishedUploads
                sessionId={sshSessionId}
                host={currentHost}
                onClose={() => setUnfinishedOpen(false)}
                onContinue={continueUpload}
              />
            </Suspense>
          )}
          <FileManagerTrashDialog
            open={trashOpen}
            onOpenChange={setTrashOpen}
            sessionId={sshSessionId}
            host={currentHost}
            onChanged={() => {
              if (sshSessionId)
                invalidateCachedFileList(sshSessionId, currentPath);
              void handleRefreshDirectory();
            }}
          />
        </div>
      )}

      {currentHost && (
        <TransferToHostDialog
          open={transferDialogOpen}
          onOpenChange={setTransferDialogOpen}
          files={transferFiles}
          move={transferMove}
          sourceHost={currentHost}
          sourceSessionId={sshSessionId}
          onConfirm={handleTransferConfirm}
        />
      )}

      {currentHost && (
        <PassphraseDialog
          isOpen={showPassphraseDialog}
          onSubmit={handlePassphraseSubmit}
          onCancel={handlePassphraseCancel}
          hostInfo={{
            ip: currentHost.ip,
            port: currentHost.port,
            username: currentHost.username,
            name: currentHost.name,
          }}
          backgroundColor="var(--tmx-content)"
        />
      )}

      <FileManagerDialogs
        nameConflict={nameConflict}
        onResolveConflict={resolveConflict}
        compressDialogFiles={compressDialogFiles}
        setCompressDialogFiles={setCompressDialogFiles}
        handleCompress={handleCompress}
        totpRequired={totpRequired}
        totpPrompt={totpPrompt}
        handleTotpSubmit={handleTotpSubmit}
        handleTotpCancel={handleTotpCancel}
        browserSignInRequired={browserSignInRequired}
        browserSignInUrl={browserSignInUrl}
        browserSignInCode={browserSignInCode}
        browserSignInLabel={browserSignInLabel}
        handleBrowserSignInContinue={handleBrowserSignInContinue}
        handleBrowserSignInCancel={handleBrowserSignInCancel}
        handleBrowserSignInOpenUrl={handleBrowserSignInOpenUrl}
        currentHost={currentHost}
        showAuthDialog={showAuthDialog}
        authDialogReason={authDialogReason}
        handleAuthDialogSubmit={handleAuthDialogSubmit}
        handleAuthDialogCancel={handleAuthDialogCancel}
        permissionsDialogFile={permissionsDialogFile}
        setPermissionsDialogFile={setPermissionsDialogFile}
        handleSavePermissions={handleSavePermissions}
        permissionsSessionId={
          hostTools && canChange ? (sshSessionId ?? undefined) : undefined
        }
        onPermissionsChanged={handleRefreshDirectory}
        sudoDialogOpen={sudoDialogOpen}
        setSudoDialogOpen={setSudoDialogOpen}
        setPendingSudoOperation={(op) =>
          op ? setPendingSudoOperation(op) : dismissSudo()
        }
        handleSudoPasswordSubmit={handleSudoPasswordSubmit}
      />
      {linkRequest && sshSessionId && (
        <Suspense fallback={null}>
          <LinkDialog
            request={linkRequest}
            sessionId={sshSessionId}
            onClose={() => setLinkRequest(null)}
            onSaved={handleRefreshDirectory}
          />
        </Suspense>
      )}
      {askFactor && (
        <ConnectVerifyPrompt
          backgroundColor="var(--tmx-content)"
          onVerified={() => {
            setAskFactor(false);
            void initializeSSHConnection();
          }}
          onCancel={() => {
            setAskFactor(false);
            if (!sshSessionId) handleAuthDialogCancel();
          }}
        />
      )}
      {currentHost && (
        <AskUsernamePrompt
          open={askingUsername}
          hostId={currentHost.id}
          hostName={currentHost.name || currentHost.ip}
          onCancel={() => {
            setAskingUsername(false);
            setHasConnectionError(true);
          }}
          onSubmit={(name) => {
            setAskedUsername(filesSessionId(currentHost), name);
            rememberUsername(currentHost.id, name);
            setAskingUsername(false);
            void initializeSSHConnection();
          }}
        />
      )}
      {dropped && (
        <ConnectionScreen
          status={
            isReconnecting || retryingDrop ? "connecting" : "disconnected"
          }
          host={currentHost.name || currentHost.ip}
          detail={connectionTarget(currentHost)}
          errorDetail={lastConnectionError}
          disconnectedMessage={t("connection.lost")}
          onManualRetry={() => {
            setRetryingDrop(true);
            void Promise.resolve(initializeSSHConnection()).finally(() =>
              setRetryingDrop(false),
            );
          }}
          onEditHost={props.onEditHost}
          onOpenTerminal={
            props.onOpenTerminalTab && (() => props.onOpenTerminalTab?.(""))
          }
          noAnswerAction={
            !!currentHost.id && <WakeButton hostId={currentHost.id} />
          }
          checkAction={<CheckButton hostId={currentHost.id} />}
        />
      )}
    </div>
  );
}

export function FileManager(props: FileManagerProps) {
  // A new protocol is a new connection, so the view starts over.
  const preferred = usePreferredProtocol(props.initialHost?.id);
  const protocol = fileProtocol(props.initialHost ?? null, preferred);
  return (
    <ConnectionLogProvider>
      <WindowManager key={protocol ?? "none"}>
        <FileManagerContent {...props} />
      </WindowManager>
    </ConnectionLogProvider>
  );
}
