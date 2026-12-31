import { ButtonGroup } from "@/components/button";
import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import { Checkbox } from "@/components/checkbox";
import type {
  SearchBarConfig,
  SearchEngine,
  WidgetEditFormProps,
} from "../types.js";

const ENGINES: { id: SearchEngine; label: string }[] = [
  { id: "google", label: "Google" },
  { id: "duckduckgo", label: "DuckDuckGo" },
  { id: "bing", label: "Bing" },
  { id: "custom", label: "homepage.engineCustom" },
];

export function SearchBarEditForm({
  config,
  onChange,
}: WidgetEditFormProps<SearchBarConfig>) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.searchEngine")}
        </label>
        <ButtonGroup<SearchEngine>
          label={t("homepage.searchEngine")}
          value={config.engine}
          onChange={(next) => onChange({ ...config, engine: next })}
          items={ENGINES.map((e) => ({ value: e.id, label: t(e.label) }))}
        />
      </div>

      {config.engine === "custom" && (
        <div className="flex flex-col gap-1">
          <label className="text-small font-strong text-fg-dim">
            {t("homepage.customSearchUrl")}
          </label>
          <Input
            aria-label={t("homepage.customSearchUrl")}
            value={config.customUrl ?? ""}
            onChange={(e) => onChange({ ...config, customUrl: e.target.value })}
            placeholder="https://example.com/search?q={q}"
            className="h-control text-small"
          />
        </div>
      )}

      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.searchPlaceholderLabel")}
        </label>
        <Input
          aria-label={t("homepage.searchPlaceholderLabel")}
          value={config.placeholder ?? ""}
          onChange={(e) =>
            onChange({ ...config, placeholder: e.target.value || undefined })
          }
          placeholder={t("homepage.searchPlaceholderHint")}
          className="h-control text-small"
        />
      </div>

      <label className="flex items-center gap-2 text-small text-fg-dim cursor-pointer">
        <Checkbox
          checked={config.openInNewTab}
          onCheckedChange={(checked) =>
            onChange({ ...config, openInNewTab: checked === true })
          }
        />
        {t("homepage.openInNewTab")}
      </label>
    </div>
  );
}
