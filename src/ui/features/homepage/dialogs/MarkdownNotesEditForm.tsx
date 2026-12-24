import { tokenColor } from "@/theme/token-color";
import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Textarea } from "@/components/textarea";
import { Checkbox } from "@/components/checkbox";

import type { MarkdownNotesConfig, WidgetEditFormProps } from "../types.js";

import { kit } from "@/components/kit-looks";
export function MarkdownNotesEditForm({
  config,
  onChange,
}: WidgetEditFormProps<MarkdownNotesConfig>) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.content")}
        </label>
        <Textarea
          aria-label={t("homepage.content")}
          value={config.content}
          onChange={(e) => onChange({ ...config, content: e.target.value })}
          className="text-normal min-h-compact-list resize-none font-mono"
        />
      </div>
      <label className="flex items-center gap-2 text-small text-fg-dim cursor-pointer">
        <Checkbox
          checked={config.renderMarkdown}
          onCheckedChange={(checked) =>
            onChange({ ...config, renderMarkdown: checked === true })
          }
        />
        {t("homepage.renderMarkdown")}
      </label>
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
