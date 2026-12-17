import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import type { ImageWidgetConfig, WidgetEditFormProps } from "../types.js";

import { kit } from "@/components/kit-looks";
export function ImageWidgetEditForm({
  config,
  onChange,
}: WidgetEditFormProps<ImageWidgetConfig>) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.imageUrl")}
        </label>
        <Input
          value={config.imageUrl}
          onChange={(e) => onChange({ ...config, imageUrl: e.target.value })}
          placeholder="https://example.com/image.png"
          className="h-control text-small"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.imageLinkUrl")}
        </label>
        <Input
          value={config.linkUrl ?? ""}
          onChange={(e) =>
            onChange({ ...config, linkUrl: e.target.value || undefined })
          }
          placeholder="https://example.com"
          className="h-control text-small"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.imageFit")}
        </label>
        <div className="flex gap-1">
          {(["contain", "cover", "fill"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => onChange({ ...config, fit: f })}
              className={`px-2 py-0 text-small capitalize ${kit.lineBox} ${config.fit === f ? `text-accent-fg ${kit.accentFill} ${kit.pickedColor}` : `text-fg-dim ${kit.lineColor}`}`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.altText")}
        </label>
        <Input
          value={config.alt ?? ""}
          onChange={(e) =>
            onChange({ ...config, alt: e.target.value || undefined })
          }
          placeholder={t("homepage.altTextPlaceholder")}
          className="h-control text-small"
        />
      </div>
    </div>
  );
}
