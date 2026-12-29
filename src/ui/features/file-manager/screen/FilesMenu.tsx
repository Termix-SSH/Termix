import { FileManagerContextMenu } from "../FileManagerContextMenu";
import { canOpenInExternalEditor } from "../lib/local-files";
import type { FilesScreenModel } from "./useFilesScreen";

function pickFiles(onPicked: (files: FileList) => void) {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.onchange = (event) => {
    const { files } = event.target as HTMLInputElement;
    if (files) onPicked(files);
  };
  input.click();
}

/** What an entry needs on the host, so FTP, WebDAV and SMB don't have it. */
function sshActions(screen: FilesScreenModel) {
  const { clipboard, windows, archive, edit, hostTools, canChange } = screen;
  if (screen.state.isFtp) return {};
  return {
    onCopy: clipboard.handleCopyFiles,
    onChangePermissions: edit.handleOpenPermissionsDialog,
    onOpenTerminal: (path: string) => windows.handleOpenTerminal(path),
    onRunExecutable: windows.handleRunExecutable,
    onProperties: windows.handleOpenProperties,
    onExtractArchive: archive.handleExtractArchive,
    onCompress: archive.handleOpenCompressDialog,
    onTransferToHost: clipboard.handleOpenTransferDialog,
    peer: screen.props.link,
    ...(hostTools && canChange
      ? {
          onCreateLink: screen.createLinkTo,
          onEditLink: (file: { path: string }) =>
            screen.setLinkRequest({ path: file.path }),
        }
      : {}),
  };
}

/** The right click menu of the file grid and the sidebar. */
export function FilesMenu({ screen }: { screen: FilesScreenModel }) {
  const { state, directory, clipboard, edit, bookmarks, opening } = screen;
  const { contextMenu, setContextMenu } = state;
  return (
    <FileManagerContextMenu
      {...sshActions(screen)}
      x={contextMenu.x}
      y={contextMenu.y}
      files={contextMenu.files}
      isVisible={contextMenu.isVisible}
      onClose={() => setContextMenu((prev) => ({ ...prev, isVisible: false }))}
      onDownload={screen.transfers.handleDownloadSelection}
      canDownloadFolders={!state.isFtp}
      downloadFoldersToLocalPane={state.localPaneAvailable}
      onPreview={opening.handleFileOpen}
      onFollow={
        screen.canSearch
          ? (file) => void opening.handleFileOpen(file, { follow: true })
          : undefined
      }
      onOpenHex={(file) => void opening.handleFileOpen(file, { hex: true })}
      onOpenExternally={
        canOpenInExternalEditor() ? opening.handleOpenExternally : undefined
      }
      onRename={edit.handleRenameFile}
      onCut={clipboard.handleCutFiles}
      onPaste={clipboard.handlePasteFiles}
      onDelete={screen.deletion.handleDeleteFiles}
      onUpload={() => pickFiles(screen.transfers.handleFilesDropped)}
      onNewFolder={edit.handleCreateNewFolder}
      onNewFile={edit.handleCreateNewFile}
      onRefresh={directory.handleRefreshDirectory}
      hasClipboard={!!state.clipboard}
      onDragToDesktop={() =>
        screen.windows.handleDragToDesktop(contextMenu.files)
      }
      onPinFile={bookmarks.handlePinFile}
      onUnpinFile={bookmarks.handleUnpinFile}
      onAddShortcut={bookmarks.handleAddShortcut}
      isPinned={bookmarks.isPinnedFile}
      currentPath={state.currentPath}
      onCopyPath={clipboard.handleCopyPath}
      onCopyFolderLink={clipboard.handleCopyFolderLink}
    />
  );
}
