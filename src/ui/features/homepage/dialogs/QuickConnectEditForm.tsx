import { Checkbox } from "@/components/checkbox";
import { useHostActions, useHosts, useTranslation } from "@/app-api";
import type {
  QuickConnectConfig,
  QuickConnectType,
  WidgetEditFormProps,
} from "../types.js";
import { quickConnectTargets } from "../quick-connect-targets.js";

import { kit } from "@/components/kit-looks";
export function QuickConnectEditForm({
  config,
  onChange,
}: WidgetEditFormProps<QuickConnectConfig>) {
  const { t } = useTranslation();
  const { hosts } = useHosts();
  const targets = quickConnectTargets(useHostActions());

  const toggleHost = (id: number) => {
    const current = config.hostIds;
    const ids = current.includes(id)
      ? current.filter((x) => x !== id)
      : [...current, id];
    onChange({ ...config, hostIds: ids });
  };

  const toggleType = (type: QuickConnectType) => {
    const types = config.connectionTypes.includes(type)
      ? config.connectionTypes.filter((x) => x !== type)
      : [...config.connectionTypes, type];
    onChange({ ...config, connectionTypes: types });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.selectHosts")}
        </label>
        <div
          role="group"
          aria-label={t("homepage.selectHosts")}
          className={`flex flex-col gap-1 max-h-form-label overflow-y-auto p-2 ${kit.lineBox}`}
        >
          {hosts.length === 0 && (
            <span className="text-small text-fg-dim">
              {t("homepage.noHosts")}
            </span>
          )}
          {hosts.map((h) => {
            const id = Number(h.id);
            return (
              <label
                key={h.id}
                className="flex items-center gap-2 text-small cursor-pointer"
              >
                <Checkbox
                  checked={config.hostIds.includes(id)}
                  onCheckedChange={() => toggleHost(id)}
                />
                <span className="truncate">{h.name || h.ip}</span>
              </label>
            );
          })}
        </div>
        <p className="text-small text-fg-dim">
          {t("homepage.hostGridAllHint")}
        </p>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.connectionTypes")}
        </label>
        <div
          role="group"
          aria-label={t("homepage.connectionTypes")}
          className="grid grid-cols-2 gap-1"
        >
          {targets.map(({ type, labelKey }) => (
            <label
              key={type}
              className="flex items-center gap-2 text-small cursor-pointer"
            >
              <Checkbox
                checked={config.connectionTypes.includes(type)}
                onCheckedChange={() => toggleType(type)}
              />
              {t(labelKey, type)}
            </label>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-small font-strong text-fg-dim">
          {t("homepage.layout")}
        </label>
        <div
          role="group"
          aria-label={t("homepage.layout")}
          className="flex gap-3"
        >
          {(["list", "grid"] as const).map((l) => (
            <label
              key={l}
              className="flex items-center gap-1 text-small cursor-pointer"
            >
              <input
                type="radio"
                name="layout"
                value={l}
                checked={config.layout === l}
                onChange={() => onChange({ ...config, layout: l })}
                className="accent-accent"
              />
              {l === "list"
                ? t("homepage.listLayout")
                : t("homepage.gridLayout")}
            </label>
          ))}
        </div>
      </div>

      <label className="flex items-center gap-2 text-small text-fg-dim cursor-pointer">
        <Checkbox
          checked={config.showStatus}
          onCheckedChange={(checked) =>
            onChange({ ...config, showStatus: checked === true })
          }
        />
        {t("homepage.showStatus")}
      </label>
    </div>
  );
}
