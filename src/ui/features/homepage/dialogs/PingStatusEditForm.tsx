import { useTranslation } from "@/app-api";
import { TrashIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { AddButton, IconButton } from "@/components/button";
import { Checkbox } from "@/components/checkbox";

import type {
  PingStatusConfig,
  PingUrl,
  WidgetEditFormProps,
} from "../types.js";

export function PingStatusEditForm({
  config,
  onChange,
}: WidgetEditFormProps<PingStatusConfig>) {
  const { t } = useTranslation();
  const { urls, refreshInterval, showLatency } = config;

  const updateUrl = (i: number, patch: Partial<PingUrl>) => {
    onChange({
      ...config,
      urls: urls.map((u, idx) => (idx === i ? { ...u, ...patch } : u)),
    });
  };
  const removeUrl = (i: number) =>
    onChange({ ...config, urls: urls.filter((_, idx) => idx !== i) });
  const addUrl = () =>
    onChange({ ...config, urls: [...urls, { label: "", url: "" }] });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 max-h-menu overflow-y-auto pe-1">
        {urls.map((u, i) => (
          <div key={i} className="flex items-center gap-1">
            <Input
              aria-label={t("homepage.pingLabel")}
              value={u.label}
              onChange={(e) => updateUrl(i, { label: e.target.value })}
              placeholder={t("homepage.pingLabel")}
              className="h-control text-small flex-1"
            />
            <Input
              aria-label={t("homepage.url")}
              value={u.url}
              onChange={(e) => updateUrl(i, { url: e.target.value })}
              placeholder="https://..."
              className="h-control text-small flex-1"
            />
            <IconButton label={t("common.remove")} onClick={() => removeUrl(i)}>
              <TrashIcon />
            </IconButton>
          </div>
        ))}
        <AddButton
          onClick={addUrl}
          className="mt-1"
          label={t("homepage.addPingUrl")}
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.refreshInterval")} ({t("homepage.seconds")})
        </label>
        <Input
          aria-label={t("homepage.refreshInterval")}
          type="number"
          min={10}
          max={3600}
          value={refreshInterval}
          onChange={(e) =>
            onChange({
              ...config,
              refreshInterval: Math.max(10, Number(e.target.value)),
            })
          }
          className="h-control text-small"
        />
      </div>

      <label className="flex items-center gap-2 text-small text-fg-dim cursor-pointer">
        <Checkbox
          checked={showLatency}
          onCheckedChange={(checked) =>
            onChange({ ...config, showLatency: checked === true })
          }
        />
        {t("homepage.showLatency")}
      </label>
    </div>
  );
}
