import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Switch } from "@/components/switch";

import type { RssFeedConfig, WidgetEditFormProps } from "../types.js";

export function RssFeedEditForm({
  config,
  onChange,
}: WidgetEditFormProps<RssFeedConfig>) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.feedUrl")}
        </label>
        <Input
          aria-label={t("homepage.feedUrl")}
          value={config.feedUrl}
          onChange={(e) => onChange({ ...config, feedUrl: e.target.value })}
          placeholder="https://example.com/feed.xml"
          className="h-control text-normal"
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
          max={50}
          value={config.maxItems}
          onChange={(e) =>
            onChange({
              ...config,
              maxItems: Math.max(1, Math.min(50, Number(e.target.value))),
            })
          }
          className="h-control text-normal"
        />
      </div>
      <div className="flex items-center justify-between">
        <label className="text-small font-strong text-fg">
          {t("homepage.showDescription")}
        </label>
        <Switch
          aria-label={t("homepage.showDescription")}
          checked={config.showDescription}
          onCheckedChange={(v) => onChange({ ...config, showDescription: v })}
        />
      </div>
    </div>
  );
}
