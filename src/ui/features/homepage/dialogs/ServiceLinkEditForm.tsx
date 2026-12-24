import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Switch } from "@/components/switch";

import type { ServiceLinkConfig, WidgetEditFormProps } from "../types.js";

import { kit } from "@/components/kit-looks";
import { tokenColor } from "@/theme/token-color";
function getAccentColor(): string {
  return tokenColor("accent");
}

export function ServiceLinkEditForm({
  config,
  onChange,
}: WidgetEditFormProps<ServiceLinkConfig>) {
  const { t } = useTranslation();
  const accent = getAccentColor();
  const showImage = config.showImage ?? true;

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
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.description")}
        </label>
        <Input
          aria-label={t("homepage.description")}
          value={config.description ?? ""}
          onChange={(e) => onChange({ ...config, description: e.target.value })}
          placeholder={t("homepage.serviceNamePlaceholder")}
          className="h-control text-normal"
        />
      </div>
      <div className="flex items-center justify-between">
        <label className="text-small font-strong text-fg">
          {t("homepage.showImage")}
        </label>
        <Switch
          aria-label={t("homepage.showImage")}
          checked={showImage}
          onCheckedChange={(v) => onChange({ ...config, showImage: v })}
        />
      </div>
      {showImage && (
        <div className="flex flex-col gap-1">
          <label className="text-small font-strong text-fg-dim">
            {t("homepage.imageUrl")}
          </label>
          <Input
            aria-label={t("homepage.imageUrl")}
            value={config.imageUrl ?? ""}
            onChange={(e) =>
              onChange({ ...config, imageUrl: e.target.value || undefined })
            }
            placeholder="https://example.com/logo.png"
            className="h-control text-normal"
          />
          <span className="text-small text-fg-dim">
            {t("homepage.imageUrlHint")}
          </span>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.color")}
        </label>
        <div className="flex items-center gap-2">
          <input
            aria-label={t("homepage.color")}
            type="color"
            value={config.accentColor || accent}
            onChange={(e) =>
              onChange({ ...config, accentColor: e.target.value })
            }
            className={`w-control h-control cursor-pointer rounded-control ${kit.lineBox}`}
          />
          <Input
            aria-label={t("homepage.color")}
            value={config.accentColor ?? ""}
            onChange={(e) =>
              onChange({ ...config, accentColor: e.target.value || undefined })
            }
            placeholder={accent}
            className="h-control text-normal flex-1"
          />
        </div>
      </div>
    </div>
  );
}
