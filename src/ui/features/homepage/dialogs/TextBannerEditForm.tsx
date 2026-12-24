import { ButtonGroup } from "@/components/button";
import { tokenColor } from "@/theme/token-color";
import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Textarea } from "@/components/textarea";

import type {
  TextBannerConfig,
  TextBannerFontSize,
  TextBannerAlign,
  TextBannerWeight,
  WidgetEditFormProps,
} from "../types.js";

import { kit } from "@/components/kit-looks";
const SIZES: { id: TextBannerFontSize; label: string }[] = [
  { id: "sm", label: "SM" },
  { id: "md", label: "MD" },
  { id: "lg", label: "LG" },
  { id: "xl", label: "XL" },
];

const ALIGNS: { id: TextBannerAlign; label: string }[] = [
  { id: "left", label: "homepage.alignLeft" },
  { id: "center", label: "homepage.alignCenter" },
  { id: "right", label: "homepage.alignRight" },
];

const WEIGHTS: { id: TextBannerWeight; label: string }[] = [
  { id: "normal", label: "homepage.weightNormal" },
  { id: "semibold", label: "homepage.weightSemibold" },
  { id: "bold", label: "homepage.weightBold" },
];

export function TextBannerEditForm({
  config,
  onChange,
}: WidgetEditFormProps<TextBannerConfig>) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.content")}
        </label>
        <Textarea
          aria-label={t("homepage.content")}
          value={config.text}
          onChange={(e) => onChange({ ...config, text: e.target.value })}
          rows={2}
          className="text-normal min-h-touch resize-none"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.fontSize")}
        </label>
        <ButtonGroup
          label={t("homepage.fontSize")}
          value={config.fontSize}
          onChange={(v) => onChange({ ...config, fontSize: v })}
          items={SIZES.map((o) => ({ value: o.id, label: t(o.label) }))}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.textAlign")}
        </label>
        <ButtonGroup
          label={t("homepage.textAlign")}
          value={config.textAlign}
          onChange={(v) => onChange({ ...config, textAlign: v })}
          items={ALIGNS.map((o) => ({ value: o.id, label: t(o.label) }))}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.fontWeight")}
        </label>
        <ButtonGroup
          label={t("homepage.fontWeight")}
          value={config.fontWeight}
          onChange={(v) => onChange({ ...config, fontWeight: v })}
          items={WEIGHTS.map((o) => ({ value: o.id, label: t(o.label) }))}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.backgroundColor")}
        </label>
        <div className="flex items-center gap-2">
          <input
            aria-label={t("homepage.backgroundColor")}
            type="color"
            value={config.backgroundColor ?? tokenColor("frame")}
            onChange={(e) =>
              onChange({ ...config, backgroundColor: e.target.value })
            }
            className={`w-control h-control cursor-pointer rounded-control ${kit.lineBox}`}
          />
          <Input
            aria-label={t("homepage.backgroundColor")}
            value={config.backgroundColor ?? ""}
            onChange={(e) =>
              onChange({
                ...config,
                backgroundColor: e.target.value || undefined,
              })
            }
            placeholder={tokenColor("frame")}
            className="h-control text-normal flex-1"
          />
          {config.backgroundColor && (
            <button
              type="button"
              onClick={() =>
                onChange({ ...config, backgroundColor: undefined })
              }
              className="text-small text-fg-dim hover:text-fg shrink-0"
            >
              {t("homepage.clearColor")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
