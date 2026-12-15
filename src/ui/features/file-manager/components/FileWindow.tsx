import { useState } from "react";
import type { SSHHost } from "../host-types";
import { DraggableWindow } from "./DraggableWindow.tsx";
import { useWindowManager } from "./WindowManager.tsx";

interface FileItem {
  name: string;
  type: "file" | "directory" | "link";
  path: string;
  size?: number;
  modified?: string;
  permissions?: string;
  owner?: string;
  group?: string;
}

interface FileWindowProps {
  windowId: string;
  file: FileItem;
  sshSessionId: string;
  sshHost: SSHHost;
  initialX?: number;
  initialY?: number;
  onFileNotFound?: (file: FileItem) => void;
}

import { FileDocument } from "./FileDocument";
export function FileWindow({
  windowId,
  file,
  sshSessionId,
  sshHost,
  initialX = 100,
  initialY = 100,
  onFileNotFound,
}: FileWindowProps) {
  const { closeWindow, maximizeWindow, focusWindow, windows } =
    useWindowManager();

  const currentWindow = windows.find((w) => w.id === windowId);
  const [mediaDimensions, setMediaDimensions] = useState<{
    width: number;
    height: number;
  }>();
  if (!currentWindow) return null;
  const handleClose = () => closeWindow(windowId);
  const handleMaximize = () => maximizeWindow(windowId);
  const handleFocus = () => focusWindow(windowId);
  return (
    <DraggableWindow
      title={file.name}
      initialX={initialX}
      initialY={initialY}
      initialWidth={800}
      initialHeight={600}
      minWidth={400}
      minHeight={300}
      onClose={handleClose}
      onMaximize={handleMaximize}
      onFocus={handleFocus}
      isMaximized={currentWindow.isMaximized}
      zIndex={currentWindow.zIndex}
      targetSize={mediaDimensions}
    >
      <FileDocument
        file={file}
        sshSessionId={sshSessionId}
        sshHost={sshHost}
        onFileNotFound={onFileNotFound}
        onClose={handleClose}
        onMediaDimensionsChange={setMediaDimensions}
      />
    </DraggableWindow>
  );
}
