import { useTranslation } from "@/app-api";
import { TrashIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { AddButton, ButtonGroup, IconButton } from "@/components/button";
import { Checkbox } from "@/components/checkbox";

import type {
  ServiceGridConfig,
  ServiceGridItem,
  WidgetEditFormProps,
} from "../types.js";

export function ServiceGridEditForm({
  config,
  onChange,
}: WidgetEditFormProps<ServiceGridConfig>) {
  const { t } = useTranslation();
  const { services, columns, showLabels, iconSize } = config;

  const updateItem = (i: number, patch: Partial<ServiceGridItem>) => {
    onChange({
      ...config,
      services: services.map((s, idx) => (idx === i ? { ...s, ...patch } : s)),
    });
  };
  const removeItem = (i: number) =>
    onChange({ ...config, services: services.filter((_, idx) => idx !== i) });
  const addItem = () =>
    onChange({ ...config, services: [...services, { label: "", url: "" }] });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1 max-h-menu overflow-y-auto pe-1">
        {services.map((s, i) => (
          <div key={i} className="flex items-center gap-1">
            <Input
              aria-label={t("homepage.linkLabel")}
              value={s.label}
              onChange={(e) => updateItem(i, { label: e.target.value })}
              placeholder={t("homepage.linkLabel")}
              className="h-control text-small flex-1"
            />
            <Input
              aria-label={t("homepage.url")}
              value={s.url}
              onChange={(e) => updateItem(i, { url: e.target.value })}
              placeholder="https://..."
              className="h-control text-small flex-1"
            />
            <IconButton
              label={t("common.remove")}
              onClick={() => removeItem(i)}
            >
              <TrashIcon />
            </IconButton>
          </div>
        ))}
        <AddButton
          onClick={addItem}
          className="mt-1"
          label={t("homepage.addService")}
        />
      </div>

      <div className="flex gap-3">
        <div className="flex flex-col gap-1">
          <label className="text-small font-strong text-fg-dim">
            {t("homepage.columns")}
          </label>
          <ButtonGroup<"2" | "3" | "4">
            label={t("homepage.columns")}
            value={String(columns) as "2" | "3" | "4"}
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
        <div className="flex flex-col gap-1">
          <label className="text-small font-strong text-fg-dim">
            {t("homepage.iconSize")}
          </label>
          <ButtonGroup<"sm" | "md" | "lg">
            label={t("homepage.iconSize")}
            value={iconSize}
            onChange={(next) => onChange({ ...config, iconSize: next })}
            items={[
              { value: "sm", label: t("homepage.sizeSmall") },
              { value: "md", label: t("homepage.sizeMedium") },
              { value: "lg", label: t("homepage.sizeLarge") },
            ]}
          />
        </div>
      </div>

      <label className="flex items-center gap-2 text-small text-fg-dim cursor-pointer">
        <Checkbox
          checked={showLabels}
          onCheckedChange={(checked) =>
            onChange({ ...config, showLabels: checked === true })
          }
        />
        {t("homepage.showLabels")}
      </label>
    </div>
  );
}
