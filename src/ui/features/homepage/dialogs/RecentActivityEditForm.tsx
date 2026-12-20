import { useActivityTypes, useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Checkbox } from "@/components/checkbox";
import type {
  RecentActivityConfig,
  ActivityType,
  WidgetEditFormProps,
} from "../types.js";

import { kit } from "@/components/kit-looks";
export function RecentActivityEditForm({
  config,
  onChange,
}: WidgetEditFormProps<RecentActivityConfig>) {
  const { t } = useTranslation();
  const activityTypes = useActivityTypes();

  const toggleType = (type: ActivityType) => {
    const next = config.filterTypes.includes(type)
      ? config.filterTypes.filter((x) => x !== type)
      : [...config.filterTypes, type];
    onChange({ ...config, filterTypes: next });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.maxItems")}
        </label>
        <Input
          type="number"
          min={1}
          max={50}
          value={config.maxItems}
          onChange={(e) =>
            onChange({
              ...config,
              maxItems: Math.max(1, Number(e.target.value)),
            })
          }
          className="h-control text-small"
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.filterActivityTypes")}
        </label>
        <div className="flex flex-wrap gap-1">
          {activityTypes.map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => toggleType(type)}
              className={`px-2 py-0 text-small ${kit.lineBox} ${
                config.filterTypes.includes(type) ||
                config.filterTypes.length === 0
                  ? `text-accent-fg ${kit.accentFill} ${kit.pickedColor}`
                  : `text-fg-dim ${kit.lineColor}`
              }`}
            >
              {type.replace("_", " ")}
            </button>
          ))}
        </div>
        <span className="text-small text-fg-dim">
          {t("homepage.filterTypesHint")}
        </span>
      </div>

      <label className="flex items-center gap-2 text-small text-fg-dim cursor-pointer">
        <Checkbox
          checked={config.showTimestamp}
          onCheckedChange={(checked) =>
            onChange({ ...config, showTimestamp: checked === true })
          }
        />
        {t("homepage.showTimestamp")}
      </label>
    </div>
  );
}
