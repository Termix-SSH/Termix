import { ButtonGroup } from "@/components/button";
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
          role="group"
          aria-label={t("homepage.hostGridHosts")}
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
        <ButtonGroup<"2" | "3" | "4">
          label={t("homepage.columns")}
          value={String(config.columns) as "2" | "3" | "4"}
          onChange={(next) =>
            onChange({ ...config, columns: Number(next) as 2 | 3 | 4 })
          }
          items={[
            { value: "2", label: "2" },
            { value: "3", label: "3" },
            { value: "4", label: "4" },
          ]}
        />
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
