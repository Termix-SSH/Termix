import { ButtonGroup } from "@/components/button";
import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import type { ImageWidgetConfig, WidgetEditFormProps } from "../types.js";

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
          aria-label={t("homepage.imageUrl")}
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
          aria-label={t("homepage.imageLinkUrl")}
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
        <ButtonGroup<"contain" | "cover" | "fill">
          label={t("homepage.imageFit")}
          value={config.fit}
          onChange={(next) => onChange({ ...config, fit: next })}
          items={[
            { value: "contain", label: t("homepage.fitContain") },
            { value: "cover", label: t("homepage.fitCover") },
            { value: "fill", label: t("homepage.fitFill") },
          ]}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.altText")}
        </label>
        <Input
          aria-label={t("homepage.altText")}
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
