import { useTranslation, usePluginComponent } from "@/app-api";
import { EmptyState } from "@/components/empty-state";
import { FileDirectoryIcon } from "@/components/icons";

export const CONTAINER_FILES = "file-manager.container-files";

/** The Files screen for a container, volume or image, when Files is on. */
export function ContainerFilesView(props: {
  dockerSessionId: string;
  kind: "container" | "volume" | "image";
  target: string;
  name: string;
  hostAddress?: string;
  isVisible?: boolean;
}) {
  const { t } = useTranslation();
  const Files = usePluginComponent(CONTAINER_FILES);
  if (!Files) {
    return (
      <EmptyState icon={FileDirectoryIcon} title={t("docker.files.off")} />
    );
  }
  return <Files {...props} />;
}
