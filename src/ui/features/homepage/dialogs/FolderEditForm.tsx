import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import type { FolderConfig, WidgetEditFormProps } from "../types.js";

import { kit } from "@/components/kit-looks";
function getAccentColor(): string {
  return (
    getComputedStyle(document.documentElement)
      .getPropertyValue("--accent-brand")
      .trim() || "#f59145"
  );
}

export function FolderEditForm({
  config,
  onChange,
}: WidgetEditFormProps<FolderConfig>) {
  const { t } = useTranslation();
  const accent = getAccentColor();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.color")}
        </label>
        <div className="flex items-center gap-2">
          <input
            type="color"
            value={config.color || accent}
            onChange={(e) => onChange({ ...config, color: e.target.value })}
            className={`w-control h-control cursor-pointer ${kit.lineBox}`}
          />
          <Input
            value={config.color ?? ""}
            onChange={(e) =>
              onChange({ ...config, color: e.target.value || undefined })
            }
            placeholder={accent}
            className="h-control text-normal flex-1"
          />
        </div>
      </div>
    </div>
  );
}
