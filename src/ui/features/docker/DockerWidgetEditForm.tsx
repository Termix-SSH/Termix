import { useHosts, useTranslation } from "@/app-api";
import { FormRow } from "@/components/form-row";
import { ToolbarSelect } from "@/components/panel-layout";
import type { DockerWidgetConfig } from "./homepage";
import { dockerEnabled } from "./types";
import { type WidgetEditFormProps } from "@/registry/homepage-widget";

const NONE = "none";

export function DockerWidgetEditForm({
  config,
  onChange,
}: WidgetEditFormProps<DockerWidgetConfig>) {
  const { t } = useTranslation();
  const { hosts } = useHosts();
  const options = hosts.filter(
    (host) => host.enableSsh !== false && dockerEnabled(host),
  );

  return (
    <FormRow label={t("common.host")}>
      <ToolbarSelect
        label={t("common.host")}
        value={config.hostId ? String(config.hostId) : NONE}
        onChange={(value) =>
          onChange({ ...config, hostId: value === NONE ? 0 : Number(value) })
        }
        options={[
          { value: NONE, label: t("common.selectHost") },
          ...options.map((host) => ({
            value: String(host.id),
            label: host.name || host.ip,
          })),
        ]}
        className="self-start"
      />
    </FormRow>
  );
}
