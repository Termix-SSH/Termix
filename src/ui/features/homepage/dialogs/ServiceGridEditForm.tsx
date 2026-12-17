import { useTranslation } from "@/app-api";
import { PlusIcon, TrashIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";

import type {
  ServiceGridConfig,
  ServiceGridItem,
  WidgetEditFormProps,
} from "../types.js";

import { kit } from "@/components/kit-looks";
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
      <div className="flex flex-col gap-1 max-h-menu overflow-y-auto pr-1">
        {services.map((s, i) => (
          <div key={i} className="flex items-center gap-1">
            <Input
              value={s.label}
              onChange={(e) => updateItem(i, { label: e.target.value })}
              placeholder={t("homepage.linkLabel")}
              className="h-control text-small flex-1"
            />
            <Input
              value={s.url}
              onChange={(e) => updateItem(i, { url: e.target.value })}
              placeholder="https://..."
              className="h-control text-small flex-1"
            />
            <button
              onClick={() => removeItem(i)}
              className="p-1 text-fg-dim hover:text-error"
            >
              <TrashIcon size={12} />
            </button>
          </div>
        ))}
        <Button
          variant="outline"
          size="sm"
          onClick={addItem}
          className="mt-1 h-control text-small gap-1"
        >
          <PlusIcon size={12} /> {t("homepage.addService")}
        </Button>
      </div>

      <div className="flex gap-3">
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
                className={`px-3 py-0 text-small ${kit.lineBox} ${columns === c ? `text-accent-fg ${kit.accentFill} ${kit.pickedColor}` : `text-fg-dim ${kit.lineColor}`}`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-small font-strong text-fg-dim">
            {t("homepage.iconSize")}
          </label>
          <div className="flex gap-1">
            {(["sm", "md", "lg"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onChange({ ...config, iconSize: s })}
                className={`px-2 py-0 text-small ${kit.lineBox} ${iconSize === s ? `text-accent-fg ${kit.accentFill} ${kit.pickedColor}` : `text-fg-dim ${kit.lineColor}`}`}
              >
                {s}
              </button>
            ))}
          </div>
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
