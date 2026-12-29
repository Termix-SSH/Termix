import { useEffect } from "react";
import { toast } from "sonner";
import { DiffWindow } from "./components/DiffWindow.tsx";
import { PropertiesWindow } from "./components/PropertiesWindow.tsx";
import { TerminalWindow } from "./components/TerminalWindow.tsx";
import { getShellPath } from "./api/properties-api";
import type { FileItem } from "./host-types";
import { getErrorMessage } from "@/lib/error-message";
import { shortcutKey } from "./lib/shortcut-key";
import type { useFilesDesktopDrag } from "./useFilesDesktopDrag";
import type { useFilesEdit } from "./useFilesEdit";
import type { useFilesState } from "./useFilesState";

export function useFilesWindows(
  stateActions: ReturnType<typeof useFilesState>,
  editActions: ReturnType<typeof useFilesEdit>,
  desktopDragActions: ReturnType<typeof useFilesDesktopDrag>,
) {
  const {
    paneVisibleRef,
    isFtp,
    currentPath,
    sshSessionId,
    t,
    openWindow,
    currentHost,
    compact,
    onOpenTerminalTab,
    blockedByLock,
  } = stateActions;
  const { handleOpenPermissionsDialog } = editActions;
  const { systemDrag, dragToDesktop } = desktopDragActions;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const activeElement = document.activeElement;
      if (
        activeElement &&
        (activeElement.tagName === "INPUT" ||
          activeElement.tagName === "TEXTAREA" ||
          (activeElement as HTMLElement).contentEditable === "true")
      ) {
        return;
      }

      if (
        shortcutKey(event).toLowerCase() === "t" &&
        event.ctrlKey &&
        event.shiftKey
      ) {
        // Every mounted tab listens, so only the visible one acts.
        if (!paneVisibleRef.current || isFtp) return;
        event.preventDefault();
        void handleOpenTerminal(currentPath);
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handleOpenTerminal changes every render, the path is passed in
  }, [currentPath, isFtp, paneVisibleRef]);

  function handleOpenProperties(file: FileItem) {
    if (!sshSessionId) {
      toast.error(t("fileManager.noSSHConnection"));
      return;
    }
    openWindow({
      title: file.name,
      x: 100,
      y: 80,
      width: 460,
      height: 420,
      isMaximized: false,
      isMinimized: false,
      component: (windowId: string) => (
        <PropertiesWindow
          windowId={windowId}
          file={file}
          sshSessionId={sshSessionId}
          initialX={100}
          initialY={80}
          onChangePermissions={handleOpenPermissionsDialog}
        />
      ),
    });
  }

  function handleFileDiff(file1: FileItem, file2: FileItem) {
    if (file1.type !== "file" || file2.type !== "file") {
      toast.error(t("fileManager.canOnlyCompareFiles"));
      return;
    }

    if (!sshSessionId || !currentHost) {
      toast.error(t("fileManager.noSSHConnection"));
      return;
    }

    const offsetX = 100;
    const offsetY = 80;

    const createWindowComponent = (windowId: string) => (
      <DiffWindow
        windowId={windowId}
        file1={file1}
        file2={file2}
        sshSessionId={sshSessionId}
        sshHost={currentHost}
        initialX={offsetX}
        initialY={offsetY}
      />
    );

    openWindow({
      title: t("fileManager.fileComparison", {
        file1: file1.name,
        file2: file2.name,
      }),
      x: offsetX,
      y: offsetY,
      width: 800,
      height: 600,
      isMaximized: compact,
      isMinimized: false,
      component: createWindowComponent,
    });

    toast.success(
      t("fileManager.comparingFiles", { file1: file1.name, file2: file2.name }),
    );
  }

  async function handleDragToDesktop(files: FileItem[]) {
    if (!currentHost || !sshSessionId) {
      toast.error(t("fileManager.noSSHConnection"));
      return;
    }

    try {
      if (systemDrag.isFileSystemAPISupported) {
        await systemDrag.handleDragToSystem(files, {
          enableToast: true,
        });
      } else {
        if (files.length === 1) {
          await dragToDesktop.dragFileToDesktop(files[0]);
        } else if (files.length > 1) {
          await dragToDesktop.dragFilesToDesktop(files);
        }
      }
    } catch (error: unknown) {
      toast.error(
        t("fileManager.dragFailed") +
          ": " +
          getErrorMessage(error, String(error)),
      );
    }
  }

  const shellPath = async (path: string) =>
    sshSessionId && !isFtp ? getShellPath(sshSessionId, path) : path;

  async function handleOpenTerminal(folder: string) {
    if (!currentHost) {
      toast.error(t("fileManager.noHostSelected"));
      return;
    }
    const path = await shellPath(folder);

    const windowCount = Date.now() % 10;
    const offsetX = 200 + windowCount * 40;
    const offsetY = 150 + windowCount * 40;

    const createTerminalComponent = (windowId: string) => (
      <TerminalWindow
        windowId={windowId}
        hostConfig={currentHost}
        initialPath={path}
        initialX={offsetX}
        initialY={offsetY}
        onPromoteToTab={onOpenTerminalTab}
      />
    );

    openWindow({
      title: t("fileManager.terminal", { host: currentHost.name, path }),
      x: offsetX,
      y: offsetY,
      width: 800,
      height: 500,
      isMaximized: compact,
      isMinimized: false,
      component: createTerminalComponent,
    });

    toast.success(
      t("terminal.terminalWithPath", { host: currentHost.name, path }),
    );
  }

  async function handleRunExecutable(file: FileItem) {
    if (blockedByLock()) return;
    if (!currentHost) {
      toast.error(t("fileManager.noHostSelected"));
      return;
    }

    if (file.type !== "file" || !file.executable) {
      toast.error(t("fileManager.onlyRunExecutableFiles"));
      return;
    }

    const fileDir = await shellPath(
      file.path.substring(0, file.path.lastIndexOf("/")),
    );
    const fileName = file.name;
    const executeCmd = `./${fileName}`;

    const windowCount = Date.now() % 10;
    const offsetX = 250 + windowCount * 40;
    const offsetY = 200 + windowCount * 40;

    const createExecutionTerminal = (windowId: string) => (
      <TerminalWindow
        windowId={windowId}
        hostConfig={currentHost}
        initialPath={fileDir}
        initialX={offsetX}
        initialY={offsetY}
        executeCommand={executeCmd}
        onPromoteToTab={onOpenTerminalTab}
      />
    );

    openWindow({
      title: t("fileManager.runningFile", { file: file.name }),
      x: offsetX,
      y: offsetY,
      width: 800,
      height: 500,
      isMaximized: compact,
      isMinimized: false,
      component: createExecutionTerminal,
    });

    toast.success(t("fileManager.runningFile", { file: file.name }));
  }
  return {
    handleFileDiff,
    handleDragToDesktop,
    handleOpenTerminal,
    handleRunExecutable,
    handleOpenProperties,
  };
}
