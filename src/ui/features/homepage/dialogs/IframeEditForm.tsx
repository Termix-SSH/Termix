import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Switch } from "@/components/switch";

import type { IframeConfig, WidgetEditFormProps } from "../types.js";

export function IframeEditForm({
  config,
  onChange,
}: WidgetEditFormProps<IframeConfig>) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.url")}
        </label>
        <Input
          aria-label={t("homepage.url")}
          value={config.url}
          onChange={(e) => onChange({ ...config, url: e.target.value })}
          placeholder="https://example.com"
          className="h-control text-normal"
        />
      </div>
      <div className="flex items-center justify-between">
        <label className="text-small font-strong text-fg">
          {t("homepage.scrolling")}
        </label>
        <Switch
          aria-label={t("homepage.scrolling")}
          checked={config.scrolling}
          onCheckedChange={(v) => onChange({ ...config, scrolling: v })}
        />
      </div>
    </div>
  );
}
