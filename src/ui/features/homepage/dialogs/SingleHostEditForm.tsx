import { useTranslation, useHosts, type PluginHostRecord } from "@/app-api";
import { Select } from "@/components/select";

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
      <Select
        aria-label={t("common.host")}
        value={hostId || ""}
        onChange={(e) => onChange(Number(e.target.value))}
      >
        <option value="">{t("common.selectHost")}</option>
        {hosts.map((h) => (
          <option key={h.id} value={h.id}>
            {h.name || h.ip}
          </option>
        ))}
      </Select>
    </div>
  );
}
