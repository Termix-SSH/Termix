import { lazy, Suspense } from "react";
import { LoadingState } from "@/components/loading-state";
import { useIsMobile } from "@/hooks/use-mobile";
import { FileManagerGrid } from "../FileManagerGrid";
import { mountForPath } from "../disk-info";
import type { FilesScreenModel } from "./useFilesScreen";

const SearchResults = lazy(() => import("../components/SearchResults"));

const parentOf = (path: string): string | null =>
  path === "/" ? null : path.substring(0, path.lastIndexOf("/")) || "/";

/** The folder's files, or what a search of its subfolders found. */
export function FilesListing({ screen }: { screen: FilesScreenModel }) {
  const mobile = useIsMobile();
  const { state, directory, transfers, edit, clipboard, search } = screen;
  const { isFtp, currentPath, sortBy, sortOrder, sshSessionId } = state;
  const { nativeDrag, handleFileDragStart, handleFileDragEnd } =
    screen.desktopDrag;
  const { link } = screen.props;

  if (search.run) {
    return (
      <Suspense fallback={<LoadingState />}>
        <SearchResults
          run={search.run}
          onStop={search.stop}
          onClose={search.close}
          onOpen={(result) => void search.openResult(result)}
          onShowFolder={search.showFolder}
        />
      </Suspense>
    );
  }

  return (
    <FileManagerGrid
      files={directory.filteredFiles}
      thumbnails={screen.thumbnails}
      availableSpace={
        mountForPath(state.diskInfo?.filesystems ?? [], currentPath)
          ?.availableHuman
      }
      searchQuery={state.searchScope === "folder" ? state.searchQuery : ""}
      isLoading={state.isLoading}
      listError={state.listError}
      selectedFiles={state.selectedFiles}
      deletingPaths={state.deletingPaths}
      onFileOpen={screen.opening.handleFileOpen}
      onFileIntent={screen.opening.prefetchFileIntent}
      onDirectoryHover={(file) =>
        state.isVisible && state.directoryPrefetchRef.current?.hover(file.path)
      }
      onDirectoryLeave={(file) =>
        state.directoryPrefetchRef.current?.cancelIntent(file.path)
      }
      onSelectionChange={state.setSelection}
      onRefresh={directory.handleRefreshDirectory}
      onUpload={transfers.handleFilesDropped}
      onUploadItems={transfers.handleItemsDropped}
      onLocalFilesDrop={
        state.localPaneAvailable || link
          ? transfers.handleLocalFilesDrop
          : undefined
      }
      parentPath={parentOf(currentPath)}
      onNavigateUp={directory.goUp}
      sortBy={sortBy}
      sortOrder={sortOrder}
      onSortChange={(field) => {
        if (field === sortBy) {
          state.setSortOrder(sortOrder === "asc" ? "desc" : "asc");
        } else {
          state.setSortBy(field);
          state.setSortOrder("asc");
        }
      }}
      onDownload={transfers.handleDownloadSelection}
      onContextMenu={clipboard.handleContextMenu}
      viewMode={mobile ? "list" : state.viewMode}
      density={state.density}
      onRename={edit.handleRenameConfirm}
      editingFile={state.editingFile}
      onStartEdit={edit.handleStartEdit}
      onCancelEdit={edit.handleCancelEdit}
      onDelete={screen.deletion.handleDeleteFiles}
      onCopy={isFtp ? undefined : clipboard.handleCopyFiles}
      onCut={clipboard.handleCutFiles}
      onPaste={clipboard.handlePasteFiles}
      onUndo={clipboard.handleUndo}
      hasClipboard={!!state.clipboard}
      sessionId={isFtp ? undefined : (sshSessionId ?? undefined)}
      onPaneDrop={
        isFtp ? undefined : (link?.onDropFromPane ?? clipboard.handlePaneDrop)
      }
      onFileDrop={clipboard.handleFileDrop}
      onFileDiff={screen.windows.handleFileDiff}
      onSystemPrefetch={nativeDrag.prefetch}
      dirSizes={directory.dirSizes}
      onSystemDragStart={handleFileDragStart}
      onSystemDragEnd={handleFileDragEnd}
      createIntent={state.createIntent}
      onConfirmCreate={edit.handleConfirmCreate}
      onCancelCreate={edit.handleCancelCreate}
      onNewFile={edit.handleCreateNewFile}
      onNewFolder={edit.handleCreateNewFolder}
    />
  );
}
