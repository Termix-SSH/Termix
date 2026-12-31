import { canBrowseFiles } from "../host-settings";
import { useHosts, useTranslation } from "@/app-api";
import { Select } from "@/components/select";
import type { FileManagerWidgetConfig } from "./homepage.js";
import { type WidgetEditFormProps } from "@/registry/homepage-widget";

export function FileManagerWidgetEditForm({
  config,
  onChange,
}: WidgetEditFormProps<FileManagerWidgetConfig>) {
  const { t } = useTranslation();
  const { hosts } = useHosts();
  const options = hosts.filter((host) => canBrowseFiles(host));

  return (
    <div className="flex flex-col gap-1">
      <label className="text-small font-strong text-fg-dim">
        {t("common.host")}
      </label>
      <Select
        aria-label={t("common.host")}
        value={config.hostId || ""}
        onChange={(e) =>
          onChange({ ...config, hostId: Number(e.target.value) })
        }
      >
        <option value="">{t("common.selectHost")}</option>
        {options.map((host) => (
          <option key={host.id} value={host.id}>
            {host.name || host.ip}
          </option>
        ))}
      </Select>
    </div>
  );
}
