import { useTranslation, useHosts, type PluginHostRecord } from "@/app-api";
import { Select2 } from "@/components/select2";

import { kit } from "@/components/kit-looks";
interface SingleHostEditFormProps {
  hostId: number;
  onChange: (hostId: number) => void;
  filter?: (host: PluginHostRecord) => boolean;
}

export function SingleHostEditForm({
  hostId,
  onChange,
  filter,
}: SingleHostEditFormProps) {
  const { t } = useTranslation();
  const { hosts: allHosts } = useHosts();
  const hosts = filter ? allHosts.filter(filter) : allHosts;

  return (
    <div className="flex flex-col gap-1">
      <label className="text-small font-strong text-fg-dim">
        {t("common.host")}
      </label>
      <Select2
        value={hostId || ""}
        onChange={(e) => onChange(Number(e.target.value))}
        className={`h-control text-small px-2 ${kit.content} ${kit.lineBox}`}
      >
        <option value="">{t("common.selectHost")}</option>
        {hosts.map((h) => (
          <option key={h.id} value={h.id}>
            {h.name || h.ip}
          </option>
        ))}
      </Select2>
    </div>
  );
}
