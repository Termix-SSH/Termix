import { ButtonGroup } from "@/components/button";
import { useTranslation } from "@/app-api";
import { Input } from "@/components/input";
import type {
  CustomApiConfig,
  CustomApiDisplayMode,
  WidgetEditFormProps,
} from "../types.js";

const MODES: { id: CustomApiDisplayMode; label: string }[] = [
  { id: "value", label: "homepage.displayValue" },
  { id: "json", label: "JSON" },
  { id: "table", label: "homepage.displayTable" },
];

export function CustomApiEditForm({
  config,
  onChange,
}: WidgetEditFormProps<CustomApiConfig>) {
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
          placeholder="https://api.example.com/data"
          className="h-control text-small"
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.displayMode")}
        </label>
        <ButtonGroup<CustomApiDisplayMode>
          label={t("homepage.displayMode")}
          value={config.displayMode}
          onChange={(next) => onChange({ ...config, displayMode: next })}
          items={MODES.map((m) => ({ value: m.id, label: t(m.label) }))}
        />
      </div>

      {config.displayMode === "value" && (
        <>
          <div className="flex flex-col gap-1">
            <label className="text-small font-strong text-fg-dim">
              {t("homepage.displayField")}
            </label>
            <Input
              aria-label={t("homepage.displayField")}
              value={config.displayField ?? ""}
              onChange={(e) =>
                onChange({
                  ...config,
                  displayField: e.target.value || undefined,
                })
              }
              placeholder="data.temperature"
              className="h-control text-small"
            />
          </div>
          <div className="flex gap-2">
            <div className="flex flex-col gap-1 flex-1">
              <label className="text-small font-strong text-fg-dim">
                {t("homepage.customApiLabel")}
              </label>
              <Input
                aria-label={t("homepage.customApiLabel")}
                value={config.label ?? ""}
                onChange={(e) =>
                  onChange({ ...config, label: e.target.value || undefined })
                }
                placeholder={t("homepage.customApiLabelPlaceholder")}
                className="h-control text-small"
              />
            </div>
            <div className="flex flex-col gap-1 w-short-field">
              <label className="text-small font-strong text-fg-dim">
                {t("homepage.customApiUnit")}
              </label>
              <Input
                aria-label={t("homepage.customApiUnit")}
                value={config.unit ?? ""}
                onChange={(e) =>
                  onChange({ ...config, unit: e.target.value || undefined })
                }
                placeholder="°C"
                className="h-control text-small"
              />
            </div>
          </div>
        </>
      )}

      {config.displayMode === "table" && (
        <div className="flex flex-col gap-1">
          <label className="text-small font-strong text-fg-dim">
            {t("homepage.jsonPath")}
          </label>
          <Input
            aria-label={t("homepage.jsonPath")}
            value={config.jsonPath ?? ""}
            onChange={(e) =>
              onChange({ ...config, jsonPath: e.target.value || undefined })
            }
            placeholder="data.items"
            className="h-control text-small"
          />
        </div>
      )}

      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.refreshInterval")} ({t("homepage.seconds")})
        </label>
        <Input
          aria-label={t("homepage.refreshInterval")}
          type="number"
          min={10}
          max={86400}
          value={config.refreshInterval}
          onChange={(e) =>
            onChange({
              ...config,
              refreshInterval: Math.max(10, Number(e.target.value)),
            })
          }
          className="h-control text-small"
        />
      </div>
    </div>
  );
}
