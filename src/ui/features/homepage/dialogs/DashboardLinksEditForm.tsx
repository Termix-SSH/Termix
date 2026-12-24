import { ButtonGroup } from "@/components/button";
import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Checkbox } from "@/components/checkbox";
import type { DashboardLinksConfig, WidgetEditFormProps } from "../types.js";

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
        <ButtonGroup<"1" | "2" | "3">
          label={t("homepage.columns")}
          value={String(config.columns) as "1" | "2" | "3"}
          onChange={(next) =>
            onChange({ ...config, columns: Number(next) as 1 | 2 | 3 })
          }
          items={[
            { value: "1", label: "1" },
            { value: "2", label: "2" },
            { value: "3", label: "3" },
          ]}
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.maxItems")}
        </label>
        <Input
          aria-label={t("homepage.maxItems")}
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
