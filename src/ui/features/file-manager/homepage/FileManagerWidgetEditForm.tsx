import { canBrowseFiles } from "../host-settings";
import { useHosts, useTranslation } from "@/app-api";
import { Select2 } from "@/components/select2";
import type {
  FileManagerWidgetConfig,
  WidgetEditFormProps,
} from "./homepage.js";

import { kit } from "@/components/kit-looks";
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
      <Select2
        value={config.hostId || ""}
        onChange={(e) =>
          onChange({ ...config, hostId: Number(e.target.value) })
        }
        className={`h-control text-small px-2 ${kit.content} ${kit.lineBox}`}
      >
        <option value="">{t("common.selectHost")}</option>
        {options.map((host) => (
          <option key={host.id} value={host.id}>
            {host.name || host.ip}
          </option>
        ))}
      </Select2>
    </div>
  );
}
