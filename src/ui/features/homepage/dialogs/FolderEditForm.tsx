import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import type { FolderConfig, WidgetEditFormProps } from "../types.js";

import { kit } from "@/components/kit-looks";
import { tokenColor } from "@/theme/token-color";
function getAccentColor(): string {
  return tokenColor("accent");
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
            aria-label={t("homepage.color")}
            type="color"
            value={config.color || accent}
            onChange={(e) => onChange({ ...config, color: e.target.value })}
            className={`w-control h-control cursor-pointer rounded-control ${kit.lineBox}`}
          />
          <Input
            aria-label={t("homepage.color")}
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
