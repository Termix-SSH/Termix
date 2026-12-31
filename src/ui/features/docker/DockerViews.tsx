import { useTranslation } from "@/app-api";
import { ToolbarSelect } from "@/components/panel-layout";
import { ViewTabs } from "@/components/view-tabs";
import { useIsMobile } from "@/hooks/use-mobile";

export type DockerView =
  "containers" | "stacks" | "images" | "volumes" | "networks" | "disk";

/**
 * The views of the Docker tool. It starts every action row, so switching
 * views never moves the buttons. A phone gets one select.
 */
export function DockerViews({
  value,
  onChange,
  stacks,
  disk,
}: {
  value: DockerView;
  onChange: (view: DockerView) => void;
  /** Stacks show only when an admin and the host turned them on. */
  stacks: boolean;
  /** Disk use needs a Linux or macOS host. */
  disk: boolean;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const tabs: { id: DockerView; label: string }[] = [
    { id: "containers", label: t("docker.containers") },
    ...(stacks
      ? [{ id: "stacks" as const, label: t("docker.stacks.title") }]
      : []),
    { id: "images", label: t("docker.resources.image.title") },
    { id: "volumes", label: t("docker.resources.volume.title") },
    { id: "networks", label: t("docker.resources.network.title") },
    ...(disk ? [{ id: "disk" as const, label: t("docker.disk.title") }] : []),
  ];
  if (isMobile) {
    return (
      <ToolbarSelect
        value={value}
        onChange={onChange}
        label={t("docker.view")}
        options={tabs.map((tab) => ({ value: tab.id, label: tab.label }))}
      />
    );
  }
  return (
    <ViewTabs
      tabs={tabs}
      value={value}
      onChange={onChange}
      label={t("docker.view")}
    />
  );
}
