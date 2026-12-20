import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Checkbox } from "@/components/checkbox";
import type { DashboardLinksConfig, WidgetEditFormProps } from "../types.js";

import { kit } from "@/components/kit-looks";
export function DashboardLinksEditForm({
  config,
  onChange,
}: WidgetEditFormProps<DashboardLinksConfig>) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.columns")}
        </label>
        <div className="flex gap-1">
          {([1, 2, 3] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => onChange({ ...config, columns: c })}
              className={`px-3 py-0 text-small ${kit.lineBox} ${config.columns === c ? `text-accent-fg ${kit.accentFill} ${kit.pickedColor}` : `text-fg-dim ${kit.lineColor}`}`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.maxItems")}
        </label>
        <Input
          type="number"
          min={1}
          max={100}
          value={config.maxItems ?? ""}
          onChange={(e) =>
            onChange({
              ...config,
              maxItems: e.target.value ? Number(e.target.value) : undefined,
            })
          }
          placeholder={t("homepage.noLimit")}
          className="h-control text-small"
        />
      </div>

      <label className="flex items-center gap-2 text-small text-fg-dim cursor-pointer">
        <Checkbox
          checked={config.showIcons}
          onCheckedChange={(checked) =>
            onChange({ ...config, showIcons: checked === true })
          }
        />
        {t("homepage.showImage")}
      </label>
    </div>
  );
}
