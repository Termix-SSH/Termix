import { useCallback, useState } from "react";
import type Guacamole from "guacamole-common-js";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import type { GuacamoleDisplayHandle } from "./GuacamoleDisplay.tsx";
import { describeUploadError } from "./guacamole-filesystem.ts";

/**
 * Files dropped on the picture. They go to the file panel's open folder, or
 * straight into the redirected drive before the panel can browse.
 */
export function useDroppedFiles(
  displayRef: React.RefObject<GuacamoleDisplayHandle | null>,
  filesystem: Guacamole.Object | null,
  uploadAllowed: boolean,
) {
  const { t } = useTranslation();
  const [fileBrowserOpen, setFileBrowserOpen] = useState(false);
  const [pendingUploads, setPendingUploads] = useState<File[]>([]);

  const onDropFiles = useCallback(
    (files: File[]) => {
      if (filesystem) {
        setPendingUploads(files);
        setFileBrowserOpen(true);
        return;
      }

      void (async () => {
        for (const file of files) {
          try {
            const display = displayRef.current;
            if (!display) throw new Error("RDP session is not ready");
            await display.uploadFile(file);
            toast.success(
              t("remoteDesktop.files.uploaded", { name: file.name }),
            );
          } catch (error) {
            toast.error(
              describeUploadError(error, (key) =>
                t(`remoteDesktop.files.${key}`, { name: file.name }),
              ),
            );
          }
        }
      })();
    },
    [displayRef, filesystem, t],
  );

  const onDropUnavailable = useCallback(() => {
    toast.error(
      t(
        uploadAllowed
          ? "remoteDesktop.files.driveUnavailable"
          : "remoteDesktop.files.uploadDisabled",
      ),
    );
  }, [uploadAllowed, t]);

  return {
    fileBrowserOpen,
    setFileBrowserOpen,
    pendingUploads,
    setPendingUploads,
    onDropFiles,
    onDropUnavailable,
  };
}
