import React from "react";
import { DraggableWindow } from "./DraggableWindow.tsx";
import { DiffViewer } from "./DiffViewer.tsx";
import { useWindowManager } from "@/features/file-manager/components/window-context.ts";
import { useTranslation } from "@/app-api";
import type { FileItem, SSHHost } from "../host-types";

interface DiffWindowProps {
  windowId: string;
  file1: FileItem;
  file2: FileItem;
  sshSessionId: string;
  sshHost: SSHHost;
  initialX?: number;
  initialY?: number;
}

export function DiffWindow({
  windowId,
  file1,
  file2,
  sshSessionId,
  sshHost,
  initialX = 150,
  initialY = 100,
}: DiffWindowProps) {
  const { t } = useTranslation();
  const { closeWindow, maximizeWindow, focusWindow, windows } =
    useWindowManager();

  const currentWindow = windows.find((w) => w.id === windowId);

  const handleClose = () => {
    closeWindow(windowId);
  };

  const handleMaximize = () => {
    maximizeWindow(windowId);
  };

  const handleFocus = () => {
    focusWindow(windowId);
  };

  if (!currentWindow) {
    return null;
  }

  return (
    <DraggableWindow
      title={t("fileManager.fileComparison", {
        file1: file1.name,
        file2: file2.name,
      })}
      initialX={initialX}
      initialY={initialY}
      initialWidth={1200}
      initialHeight={700}
      minWidth={800}
      minHeight={500}
      onClose={handleClose}
      onMaximize={handleMaximize}
      onFocus={handleFocus}
      isMaximized={currentWindow.isMaximized}
      zIndex={currentWindow.zIndex}
    >
      <DiffViewer
        file1={file1}
        file2={file2}
        sshSessionId={sshSessionId}
        sshHost={sshHost}
      />
    </DraggableWindow>
  );
}
