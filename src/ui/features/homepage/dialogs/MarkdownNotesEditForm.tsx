import { tokenColor } from "@/theme/token-color";
import { useTranslation } from "@/app-api";
import { Textarea } from "@/components/textarea";
import { Checkbox } from "@/components/checkbox";

import { ColorField } from "./ColorField";
import type { MarkdownNotesConfig, WidgetEditFormProps } from "../types.js";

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
      <ColorField
        label={t("homepage.backgroundColor")}
        value={config.backgroundColor}
        fallback={tokenColor("frame")}
        onChange={(backgroundColor) => onChange({ ...config, backgroundColor })}
        clearable
      />
    </div>
  );
}
