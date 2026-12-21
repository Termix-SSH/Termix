import { createContext, useContext, useState } from "react";
import { Button } from "@/components/button";
import { SectionCard, SettingRow } from "@/components/section-card";
import { Switch } from "@/components/switch";
import { FormFooter } from "@/components/form-row";
import { InlineView } from "@/components/surface/surface-scope";
import { Input } from "@/components/input";
import { Select } from "@/components/select";
import { useTranslation } from "@/app-api";
import { SlidersIcon } from "@/components/icons";
import {
  CARD_SETTINGS,
  GRID_COLUMNS,
  MIN_CARD_COLUMNS,
  sanitizeCardSettings,
  type HostMetricsCardId,
  type HostMetricsCardSettings,
  type HostMetricsLayout,
} from "../../../types/host-metrics/host-metrics.js";

export const CardSettingsContext = createContext<HostMetricsCardSettings>({});
export const useCardSettings = () => useContext(CardSettingsContext);
export function chartHeight(
  settings: HostMetricsCardSettings,
  regular: number,
) {
  return Math.round(
    regular *
      (settings.chartSize === "compact"
        ? 0.65
        : settings.chartSize === "large"
          ? 1.5
          : 1),
  );
}

export function CardSettingsView({
  id,
  label,
  slot,
  renderedHeight = 160,
  onSave,
  onClose,
}: {
  id: HostMetricsCardId;
  label: string;
  slot: HostMetricsLayout["slots"][number];
  renderedHeight?: number;
  onSave: (patch: Partial<HostMetricsLayout["slots"][number]>) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(slot.settings ?? {});
  const [width, setWidth] = useState<number | "">(slot.w ?? MIN_CARD_COLUMNS);
  const [height, setHeight] = useState<number | "">(slot.height ?? "");
  const current = width === "" ? MIN_CARD_COLUMNS : width;
  const valid =
    Number.isInteger(width) &&
    current >= MIN_CARD_COLUMNS &&
    current <= GRID_COLUMNS &&
    (height === "" ||
      (Number.isFinite(height) && height >= 80 && height <= 10000));
  const text = (key: string) => t(`hostMetrics.cardSettings.${key}`);
  return (
    <InlineView
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("hostMetrics.cardSettings.title", { card: label })}
      icon={<SlidersIcon className="size-4" />}
      footer={
        <FormFooter
          onCancel={onClose}
          onSave={() => {
            onSave({
              settings: sanitizeCardSettings(id, draft),
              w: current,
              height: height === "" ? null : Math.round(height),
            });
            onClose();
          }}
          disabled={!valid}
          saveLabel={t("common.save")}
          cancelLabel={t("common.cancel")}
        />
      }
    >
      <div className="flex flex-col gap-3">
        <SectionCard
          title={text("size")}
          actions={
            <Button variant="ghost" size="sm" onClick={() => setHeight("")}>
              {text("autoSize")}
            </Button>
          }
        >
          <SettingRow label={text("widthColumns")}>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={text("narrower")}
              onClick={() => setWidth(Math.max(MIN_CARD_COLUMNS, current - 1))}
            >
              -
            </Button>
            <Input
              type="number"
              aria-label={text("widthColumns")}
              className="w-short-field"
              min={MIN_CARD_COLUMNS}
              max={GRID_COLUMNS}
              step={1}
              value={width}
              onChange={(event) =>
                setWidth(
                  event.target.value === "" ? "" : event.target.valueAsNumber,
                )
              }
            />
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={text("wider")}
              onClick={() => setWidth(Math.min(GRID_COLUMNS, current + 1))}
            >
              +
            </Button>
          </SettingRow>
          <SettingRow label={text("height")} description={text("sizeHint")}>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={text("shorter")}
              onClick={() =>
                setHeight(
                  Math.max(80, (height === "" ? renderedHeight : height) - 10),
                )
              }
            >
              -
            </Button>
            <Input
              type="number"
              aria-label={text("height")}
              className="w-short-field"
              min={80}
              max={10000}
              step={1}
              value={height}
              placeholder={text("auto")}
              onChange={(event) =>
                setHeight(
                  event.target.value === "" ? "" : event.target.valueAsNumber,
                )
              }
            />
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={text("taller")}
              onClick={() =>
                setHeight(
                  Math.min(
                    10000,
                    (height === "" ? renderedHeight : height) + 10,
                  ),
                )
              }
            >
              +
            </Button>
          </SettingRow>
        </SectionCard>
        {!!CARD_SETTINGS[id]?.length && (
          <SectionCard
            title={text("display")}
            actions={
              <Button variant="ghost" size="sm" onClick={() => setDraft({})}>
                {text("defaults")}
              </Button>
            }
          >
            {(CARD_SETTINGS[id] ?? []).map((key) =>
              key === "chartSize" ? (
                <SettingRow key={key} label={text(key)}>
                  <Select
                    aria-label={text(key)}
                    value={draft.chartSize ?? "regular"}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        chartSize: event.target
                          .value as HostMetricsCardSettings["chartSize"],
                      })
                    }
                  >
                    {["compact", "regular", "large"].map((value) => (
                      <option key={value} value={value}>
                        {text(value)}
                      </option>
                    ))}
                  </Select>
                </SettingRow>
              ) : (
                <SettingRow key={key} label={text(key)}>
                  <Switch
                    aria-label={text(key)}
                    checked={
                      key === "showCoreGraphs"
                        ? draft[key] === true
                        : draft[key] !== false
                    }
                    onCheckedChange={(checked) =>
                      setDraft({ ...draft, [key]: checked === true })
                    }
                  />
                </SettingRow>
              ),
            )}
          </SectionCard>
        )}
      </div>
    </InlineView>
  );
}
