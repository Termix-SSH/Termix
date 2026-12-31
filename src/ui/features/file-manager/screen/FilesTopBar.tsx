import { ToolbarSelect } from "@/components/panel-layout";
import { FileManagerToolbar } from "../FileManagerToolbar";
import type { SSHHost } from "../host-types";
import { isReadOnlyHost, setEditLocked } from "../lib/edit-lock";
import { setPreferredProtocol, type FileProtocol } from "../lib/file-protocol";
import { OpenFilesSelect } from "./OpenFilesSelect";
import type { FilesScreenModel } from "./useFilesScreen";

/** The toolbar over the folder, with what this host and share allow. */
export function FilesTopBar({
  screen,
  host,
}: {
  screen: FilesScreenModel;
  host: SSHHost;
}) {
  const { state, directory, transfers, edit, search } = screen;
  const { t, isFtp, sshSessionId, protocol, protocolOptions } = state;
  const localPaneOpen = state.localPaneAvailable && state.localPaneOpen;
  return (
    <FileManagerToolbar
      t={t}
      editLocked={state.editLocked}
      onToggleEditLock={
        isReadOnlyHost(host)
          ? undefined
          : () => setEditLocked(host.id, !state.editLocked)
      }
      currentPath={state.currentPath}
      navIndex={state.navIndex}
      navHistoryLength={state.navHistory.length}
      isLoading={state.isLoading}
      sshSessionId={sshSessionId}
      selectedFiles={state.selectedFiles}
      searchQuery={state.searchQuery}
      setSearchQuery={state.setSearchQuery}
      searchScope={state.searchScope}
      setSearchScope={screen.canSearch ? search.changeScope : undefined}
      onSearch={() => search.start(state.searchQuery)}
      canSearchContents={!isFtp}
      viewMode={state.viewMode}
      setViewMode={state.setViewMode}
      density={state.density}
      setDensity={state.setDensity}
      sortBy={state.sortBy}
      setSortBy={state.setSortBy}
      sortOrder={state.sortOrder}
      setSortOrder={state.setSortOrder}
      setMobileSidebarOpen={state.setMobileSidebarOpen}
      goBack={directory.goBack}
      goForward={directory.goForward}
      goUp={directory.goUp}
      navigateTo={directory.navigateTo}
      handleRefreshDirectory={directory.handleRefreshDirectory}
      handleDeleteFiles={screen.deletion.handleDeleteFiles}
      handleCopyFiles={isFtp ? undefined : screen.clipboard.handleCopyFiles}
      openFiles={
        screen.documents.documents.length > 0 && (
          <OpenFilesSelect screen={screen} />
        )
      }
      protocolSwitch={
        protocolOptions.length > 1 && protocol ? (
          <ToolbarSelect<FileProtocol>
            value={protocol}
            onChange={(next) => setPreferredProtocol(host.id, next)}
            label={t("fileManager.protocol")}
            options={protocolOptions.map((value) => ({
              value,
              label: t(`fileManager.protocols.${value}`),
            }))}
          />
        ) : undefined
      }
      onOpenUnfinished={
        isFtp || !sshSessionId
          ? undefined
          : () => screen.setUnfinishedOpen(true)
      }
      handleFilesDropped={transfers.handleFilesDropped}
      handleCreateNewFolder={edit.handleCreateNewFolder}
      handleCreateNewFile={edit.handleCreateNewFile}
      showLocalPaneToggle={state.localPaneAvailable}
      localPaneOpen={localPaneOpen}
      onToggleLocalPane={state.toggleLocalPane}
      onToggleSidebar={state.toggleSidebar}
      compact={state.compact}
    />
  );
}
