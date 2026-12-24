import React from "react";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { UploadIcon } from "@/components/icons";
import type { DockerContainer } from "./types";
import { useUpdates } from "@/features/docker/use-updates";
import { UpdatesContext } from "@/features/docker/use-updates";

export const UpdatesProvider = UpdatesContext.Provider;

/** Update the container directly from its name cell. */
export function UpdateBadge({ container }: { container: DockerContainer }) {
  const { t } = useTranslation();
  const updates = useUpdates();
  if (updates.statusOf(container.image)?.status !== "update") return null;
  return (
    <IconButton
      label={t("docker.updates.update")}
      className="text-link"
      busy={updates.updating.has(container.id)}
      disabled={updates.updating.size > 0}
      onClick={(event) => {
        event.stopPropagation();
        updates.update(container);
      }}
    >
      <UploadIcon />
    </IconButton>
  );
}
