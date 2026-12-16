import { ContainerIcon } from "@/components/icons";
import { useHost, useTranslation } from "@/app-api";
import { WidgetTitle } from "@/lib/widget-title";
import { DockerWidgetEditForm } from "./DockerWidgetEditForm";
import { DockerScreen } from "./DockerScreen";
import {
  GRID_SIZE,
  type DockerWidgetConfig,
  type WidgetComponentProps,
  type WidgetDefinition,
} from "./homepage";
import { dockerEnabled, toDockerHost } from "./types";

function DockerWidget({
  widget,
  config,
}: WidgetComponentProps<DockerWidgetConfig>) {
  const { t } = useTranslation();
  const record = useHost(config.hostId || undefined);

  if (!config.hostId || !record || !dockerEnabled(record)) {
    return (
      <div className="flex flex-col items-center justify-center w-full h-full gap-2 text-fg-dim">
        <ContainerIcon size={20} />
        <span className="text-small">{t("common.noHostConfigured")}</span>
      </div>
    );
  }

  const host = toDockerHost(record);
  return (
    <div className="flex flex-col w-full h-full overflow-hidden">
      <WidgetTitle title={widget.title} icon={<ContainerIcon size={11} />} />
      <div
        className="flex-1 overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <DockerScreen host={host} />
      </div>
    </div>
  );
}

/** Registered by the plugin while it runs. */
export const dockerWidget: WidgetDefinition<DockerWidgetConfig> = {
  id: "docker_widget",
  name: "Docker Manager",
  description: "Embedded Docker container manager for a configured host",
  category: "system",
  icon: <ContainerIcon size={14} />,
  defaultConfig: { hostId: 0 },
  defaultSize: { w: GRID_SIZE * 20, h: GRID_SIZE * 14 },
  minSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 8 },
  components: { view: DockerWidget, editForm: DockerWidgetEditForm },
};
