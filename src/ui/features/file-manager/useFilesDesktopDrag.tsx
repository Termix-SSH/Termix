import { useCallback, useRef } from "react";
import { toast } from "sonner";
import { useDragToDesktop } from "./hooks/useDragToDesktop";
import { useDragToSystemDesktop } from "./hooks/useDragToSystemDesktop";
import { useNativeDragOut } from "./hooks/useNativeDragOut";
import type { FileItem } from "./host-types";
import { getLocalHome } from "./lib/local-files";
import type { useFilesState } from "./useFilesState";

export function useFilesDesktopDrag(
  stateActions: ReturnType<typeof useFilesState>,
) {
  const { sshSessionId, currentHost, t, clearSelection } = stateActions;

  const dragToDesktop = useDragToDesktop({
    sshSessionId: sshSessionId || "",
    sshHost: currentHost!,
  });

  const systemDrag = useDragToSystemDesktop({
    sshSessionId: sshSessionId || "",
    sshHost: currentHost!,
  });

  const nativeDrag = useNativeDragOut(sshSessionId || "");
  const nativeDragStarted = useRef(false);

  const handleFileDragStart = useCallback(
    (files: FileItem[]) => {
      nativeDragStarted.current = nativeDrag.start(files);
      if (nativeDragStarted.current) {
        // Cancelled HTML5 drags get no dragend, so clean up on a timer.
        systemDrag.cancelDragToSystem();
        setTimeout(() => nativeDrag.cleanup(), 120000);
      }
      return nativeDragStarted.current;
    },
    [nativeDrag, systemDrag],
  );

  const localTransfersRef = useRef<{
    downloadRemoteItems: (items: FileItem[], dir: string) => Promise<void>;
  } | null>(null);

  const handleFileDragEnd = useCallback(
    (e: DragEvent, draggedFiles: FileItem[]) => {
      if (nativeDragStarted.current) {
        nativeDragStarted.current = false;
        systemDrag.cancelDragToSystem();
        setTimeout(() => nativeDrag.cleanup(), 30000);
        return;
      }

      const isOutside =
        e.clientX < 0 ||
        e.clientX > window.innerWidth ||
        e.clientY < 0 ||
        e.clientY > window.innerHeight;

      if (isOutside) {
        if (draggedFiles.length === 0) {
          return;
        }

        // Frame plugins can't start an OS drag, so a drop outside saves to
        // the desktop's Downloads folder (files, folders, any size).
        void getLocalHome()
          .then(({ home, separator }) => {
            toast.info(t("fileManager.dragOutDownloading"));
            return localTransfersRef.current!.downloadRemoteItems(
              draggedFiles,
              `${home}${separator}Downloads`,
            );
          })
          .then(() => clearSelection())
          .catch(() => {
            systemDrag.startDragToSystem(draggedFiles, {
              enableToast: true,
              onSuccess: () => clearSelection(),
            });
            systemDrag.handleDragEnd(e);
          });
      } else {
        systemDrag.cancelDragToSystem();
      }
    },
    [systemDrag, nativeDrag, clearSelection, t],
  );
  return {
    localTransfersRef,
    systemDrag,
    dragToDesktop,
    nativeDrag,
    handleFileDragStart,
    handleFileDragEnd,
  };
}
