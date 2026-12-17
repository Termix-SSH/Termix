import { Checkbox } from "@/components/checkbox";
import { useHosts, useTranslation } from "@/app-api";
import type { HostGridConfig, WidgetEditFormProps } from "../types.js";

import { kit } from "@/components/kit-looks";
export function HostGridEditForm({
  config,
  onChange,
}: WidgetEditFormProps<HostGridConfig>) {
  const { t } = useTranslation();
  const { hosts } = useHosts();

  const toggleHost = (id: number) => {
    const next = config.hostIds.includes(id)
      ? config.hostIds.filter((x) => x !== id)
      : [...config.hostIds, id];
    onChange({ ...config, hostIds: next });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.hostGridHosts")}
        </label>
        <div
          className={`flex flex-col gap-1 max-h-form-label overflow-y-auto p-1 ${kit.lineBox}`}
        >
          {hosts.length === 0 && (
            <span className="text-small text-fg-dim p-1">
              {t("homepage.noHosts")}
            </span>
          )}
          {hosts.map((h) => {
            const id = Number(h.id);
            return (
              <label
                key={h.id}
                className={`flex items-center gap-2 text-small cursor-pointer px-1 py-0 ${kit.hover}`}
              >
                <Checkbox
                  checked={config.hostIds.includes(id)}
                  onCheckedChange={() => toggleHost(id)}
                />
                {h.name}
              </label>
            );
          })}
        </div>
        <span className="text-small text-fg-dim">
          {t("homepage.hostGridAllHint")}
        </span>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.columns")}
        </label>
        <div className="flex gap-1">
          {([2, 3, 4] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => onChange({ ...config, columns: c })}
              className={`px-3 py-0 text-small font-strong ${kit.lineBox} ${config.columns === c ? `text-accent-fg ${kit.accentFill} ${kit.pickedColor}` : `text-fg-dim ${kit.lineColor}`}`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      <label className="flex items-center gap-2 text-small text-fg-dim cursor-pointer">
        <Checkbox
          checked={config.showIp}
          onCheckedChange={(checked) =>
            onChange({ ...config, showIp: checked === true })
          }
        />
        {t("homepage.showIp")}
      </label>
    </div>
  );
}
