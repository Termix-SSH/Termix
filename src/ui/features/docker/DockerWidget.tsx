import { lazy, Suspense } from "react";
import { ContainerIcon } from "@/components/icons";
import { useHost, useTranslation } from "@/app-api";
import { WidgetTitle } from "@/components/widget-title";
import { DockerWidgetEditForm } from "./DockerWidgetEditForm";
import { type DockerWidgetConfig } from "./homepage";
import { dockerEnabled, toDockerHost } from "./types";
import {
  GRID_SIZE,
  type WidgetComponentProps,
  type WidgetDefinition,
} from "@/registry/homepage-widget";

const DockerScreen = lazy(() =>
  import("./DockerScreen").then((m) => ({ default: m.DockerScreen })),
);

function DockerWidget({
  widget,
  config,
}: WidgetComponentProps<DockerWidgetConfig>) {
  const { t } = useTranslation();
  const record = useHost(config.hostId || undefined);

  if (!config.hostId || !record || !dockerEnabled(record)) {
    return (
      <div className="flex flex-col items-center justify-center w-full h-full gap-2 text-fg-dim">
        <ContainerIcon size={16} />
        <span className="text-small">{t("common.noHostConfigured")}</span>
      </div>
    );
  }

  const host = toDockerHost(record);
  return (
    <div className="flex flex-col w-full h-full overflow-hidden">
      <WidgetTitle title={widget.title} icon={<ContainerIcon size={12} />} />
      <div
        className="flex-1 overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <Suspense fallback={null}>
          <DockerScreen host={host} />
        </Suspense>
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
  icon: <ContainerIcon size={16} />,
  defaultConfig: { hostId: 0 },
  defaultSize: { w: GRID_SIZE * 20, h: GRID_SIZE * 14 },
  minSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 8 },
  components: { view: DockerWidget, editForm: DockerWidgetEditForm },
};
