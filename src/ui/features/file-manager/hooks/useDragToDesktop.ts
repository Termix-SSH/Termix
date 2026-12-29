import { useState, useCallback } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { downloadSSHFile } from "../api/ssh-file-operations-api";
import type { FileItem, SSHHost } from "../host-types";
import { desktopBridge } from "@/lib/desktop-bridge";

interface DragToDesktopState {
  isDragging: boolean;
  isDownloading: boolean;
  progress: number;
  error: string | null;
}

interface UseDragToDesktopProps {
  sshSessionId: string;
  sshHost: SSHHost;
}

interface DragToDesktopOptions {
  enableToast?: boolean;
  onSuccess?: () => void;
  onError?: (error: string) => void;
}

export function useDragToDesktop({ sshSessionId }: UseDragToDesktopProps) {
  const { t } = useTranslation();
  const [state, setState] = useState<DragToDesktopState>({
    isDragging: false,
    isDownloading: false,
    progress: 0,
    error: null,
  });

  /** Writes the files next to the app, then lets the system drag them. */
  const drag = useCallback(
    async (
      files: FileItem[],
      { enableToast = true, onSuccess, onError }: DragToDesktopOptions,
    ) => {
      const refuse = (key: string) => {
        const error = t(key);
        if (enableToast) toast.error(error);
        onError?.(error);
        return false;
      };
      const bridge = desktopBridge();
      if (!bridge) return refuse("fileManager.desktopAppOnly");
      const list = files.filter((file) => file.type === "file");
      if (list.length === 0) return refuse("fileManager.onlyFilesToDesktop");
      const single = list.length === 1;

      try {
        setState((prev) => ({
          ...prev,
          isDownloading: true,
          progress: 0,
          error: null,
        }));

        const contents = await Promise.all(
          list.map(async (file) => {
            const response = await downloadSSHFile(sshSessionId, file.path);
            if (typeof response?.content !== "string") {
              throw new Error("Unable to get file content");
            }
            return response.content;
          }),
        );
        setState((prev) => ({ ...prev, progress: single ? 50 : 40 }));

        const encoding = "base64" as const;
        const name = single ? list[0].name : `Files_${Date.now()}`;
        const temp = single
          ? await bridge.createTempFile({
              fileName: name,
              content: contents[0],
              encoding,
            })
          : await bridge.createTempFolder({
              folderName: name,
              files: list.map((file, index) => ({
                relativePath: file.name,
                content: contents[index],
                encoding,
              })),
            });
        const { tempId } = temp;
        if (!temp.success || !tempId) {
          throw new Error(
            temp.error ||
              `Failed to create temporary ${single ? "file" : "folder"}`,
          );
        }

        setState((prev) => ({ ...prev, progress: 80, isDragging: true }));

        const dragResult = await bridge.startDragToDesktop({
          tempId,
          fileName: name,
        });
        if (!dragResult.success) {
          throw new Error(dragResult.error || "Failed to start dragging");
        }

        setState((prev) => ({ ...prev, progress: 100 }));
        if (enableToast) {
          toast.success(
            single
              ? t("fileManager.dragToDesktop", { name })
              : t("fileManager.dragFilesToDesktop", { count: list.length }),
          );
        }
        onSuccess?.();

        setTimeout(
          async () => {
            await bridge.cleanupTempFile(tempId);
            setState((prev) => ({
              ...prev,
              isDragging: false,
              isDownloading: false,
              progress: 0,
            }));
          },
          single ? 10000 : 15000,
        );
        return true;
      } catch (error: unknown) {
        const message =
          (error as { message?: string }).message ||
          t("fileManager.unknownError");
        setState((prev) => ({
          ...prev,
          isDownloading: false,
          isDragging: false,
          progress: 0,
          error: message,
        }));
        if (enableToast) {
          toast.error(t("fileManager.dragFailedDetail", { error: message }));
        }
        onError?.(message);
        return false;
      }
    },
    [sshSessionId, t],
  );

  const dragFileToDesktop = useCallback(
    (file: FileItem, options: DragToDesktopOptions = {}) =>
      drag([file], options),
    [drag],
  );

  const dragFilesToDesktop = useCallback(
    (files: FileItem[], options: DragToDesktopOptions = {}) =>
      drag(files, options),
    [drag],
  );

  return {
    ...state,
    isElectron: !!desktopBridge(),
    dragFileToDesktop,
    dragFilesToDesktop,
  };
}
