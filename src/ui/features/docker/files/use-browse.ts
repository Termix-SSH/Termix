import React from "react";
import { toast } from "sonner";
import { useTranslation, usePluginComponent } from "@/app-api";
import { useConfirm } from "@/components/surface/surface-scope";
import { getErrorMessage } from "@/lib/error-message";
import { useDockerApi } from "../docker-api";
import { CONTAINER_FILES } from "./ContainerFilesView";

export interface Browsed {
  kind: "volume" | "image";
  name: string;
}

/** The small image a volume is read with when the host has none. */
const HELPER_IMAGE = "busybox:latest";

/**
 * The volume or image whose files are open. `browse` is undefined while the
 * Files screen is off or the host can't be browsed.
 */
export function useBrowse(sessionId: string | null, available: boolean) {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const confirm = useConfirm();
  const Files = usePluginComponent(CONTAINER_FILES);
  const [browsed, setBrowsed] = React.useState<Browsed | null>(null);

  React.useEffect(() => setBrowsed(null), [sessionId]);

  const open = async (next: Browsed) => {
    if (!sessionId) return;
    if (next.kind === "volume") {
      try {
        const images = await docker.listImages(sessionId);
        const usable = images.some(
          (image) => image.repository !== "<none>" && image.tag !== "<none>",
        );
        if (!usable) {
          const pull = await confirm({
            title: t("docker.files.pullTitle", { image: HELPER_IMAGE }),
            description: t("docker.files.pullBody"),
            confirmLabel: t("docker.files.pull"),
            cancelLabel: t("common.cancel"),
          });
          if (!pull) return;
          await docker.resourceAction(sessionId, "pull-image", {
            image: HELPER_IMAGE,
          });
        }
      } catch (error) {
        toast.error(getErrorMessage(error, t("docker.files.failed")));
        return;
      }
    }
    setBrowsed(next);
  };

  return {
    browsed,
    close: () => setBrowsed(null),
    browse: Files && available ? open : undefined,
  };
}
