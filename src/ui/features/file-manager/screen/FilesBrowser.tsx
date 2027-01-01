import { Pane } from "@/components/pane";
import { SplitHandle } from "@/components/split-handle";
import { cn } from "@/lib/utils";
import { FileManagerSidebar } from "../FileManagerSidebar";
import { LocalFilePane } from "../LocalFilePane";
import type { SSHHost } from "../host-types";
import { FilesListing } from "./FilesListing";
import { FilesMenu } from "./FilesMenu";
import { FilesTopBar } from "./FilesTopBar";
import type { FilesScreenModel } from "./useFilesScreen";

const LOCAL_PANE_MIN_WIDTH = 300;
const SIDEBAR_MIN_WIDTH = 160;

interface Props {
  screen: FilesScreenModel;
  host: SSHHost;
}

/** Places and the folder tree: beside the files, or over them on a phone. */
function SidebarColumn({ screen, host }: Props) {
  const { state, directory, bookmarks } = screen;
  const { mobileSidebarOpen, sidebarOpen, sidebarSize, setMobileSidebarOpen } =
    state;
  return (
    <>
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
            ? "fixed inset-s-0 top-0 bottom-0 w-sidebar z-30 flex pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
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
            density={state.density}
            currentHost={host}
            currentPath={state.currentPath}
            onPathChange={(path) => {
              directory.navigateTo(path);
              setMobileSidebarOpen(false);
            }}
            onFileOpen={(item) => {
              setMobileSidebarOpen(false);
              void screen.opening.handleSidebarFileOpen(item);
            }}
            onItemContextMenu={screen.clipboard.handleSidebarItemContextMenu}
            onTogglePin={(item, pinned) => {
              const file = {
                name: item.name,
                path: item.path,
                type: "file" as const,
              };
              return pinned
                ? bookmarks.handleUnpinFile(file)
                : bookmarks.handlePinFile(file);
            }}
            sshSessionId={state.sshSessionId ?? undefined}
            refreshTrigger={state.sidebarRefreshTrigger}
            onOpenTrash={
              state.isFtp
                ? undefined
                : () => {
                    setMobileSidebarOpen(false);
                    state.setTrashOpen(true);
                  }
            }
            diskInfo={state.diskInfo ?? undefined}
          />
        </Pane>
      </div>
      {sidebarOpen && !mobileSidebarOpen && (
        <div className="relative hidden w-0 shrink-0 md:block">
          <SplitHandle
            label={state.t("fileManager.resizeSidebar")}
            onResize={sidebarSize.resize}
            onDoubleClick={sidebarSize.resetWidth}
            onResizeEnd={sidebarSize.finishResize}
          />
        </div>
      )}
    </>
  );
}

/** This computer's files beside the host's, in the desktop app. */
function LocalColumn({ screen }: { screen: FilesScreenModel }) {
  const { state, transfers } = screen;
  const { localPaneSize, localPanePath } = state;
  if (!state.localPaneAvailable || !state.localPaneOpen) return null;
  return (
    <>
      <Pane
        edge={state.sidebarOpen ? "start" : "none"}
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
          refreshToken={state.localPaneRefreshToken}
          onClose={state.toggleLocalPane}
          onRemoteItemsDropped={transfers.handleRemoteItemsDroppedToLocal}
          onUploadToRemote={transfers.handleLocalFilesDrop}
        />
      </Pane>
      <div className="relative hidden w-0 shrink-0 md:block">
        <SplitHandle
          label={state.t("fileManager.resizeLocalPane")}
          onResize={localPaneSize.resize}
          onDoubleClick={localPaneSize.resetWidth}
          onResizeEnd={localPaneSize.finishResize}
        />
      </div>
    </>
  );
}

/** The toolbar, then the sidebar, this computer's files and the folder. */
export function FilesBrowser({ screen, host }: Props) {
  const { state } = screen;
  return (
    <>
      <FilesTopBar screen={screen} host={host} />
      <Pane
        edge="top"
        ref={state.panesRowRef}
        className="flex-1 flex min-h-0 relative"
        {...screen.transfers.dragHandlers}
      >
        <SidebarColumn screen={screen} host={host} />
        <LocalColumn screen={screen} />
        <Pane
          edge={state.sidebarOpen || state.localPaneOpen ? "start" : "none"}
          className="flex-1 basis-0 relative overflow-hidden min-h-0 flex flex-col"
        >
          <div className="flex-1 relative min-h-0 h-full">
            <FilesListing screen={screen} />
            <FilesMenu screen={screen} />
          </div>
        </Pane>
      </Pane>
    </>
  );
}
