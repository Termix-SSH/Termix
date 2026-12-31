import { featureSettings, patchFeatureSettings } from "@/lib/feature-settings";
import { IconButton, AddButton } from "@/components/button";
import { HostDefaultBadge } from "@/components/host-default-badge";
import { useIsDefaultsEditor } from "@/contexts/host-defaults";
import { Input } from "@/components/input";
import { SectionCard, SettingRow, FakeSwitch } from "@/components/section-card";
import { useState } from "react";
import { useTranslation, type HostEditorSectionProps } from "@/app-api";
import {
  DashboardIcon,
  DatabaseIcon,
  ServerIcon,
  ShieldIcon,
  TrashIcon,
} from "@/components/icons";

import { readHostMetricsSettings } from "../../../types/host-metrics/stats-widgets.js";

import { kit } from "@/components/kit-looks";
import { useToolSwitchShown } from "@/hosts/editor/tool-switch-context";
const PLUGIN_ID = "host-metrics";

/**
 * The Host Metrics section of the host editor. Its values are this plugin's
 * host settings, carried on form.pluginSettings and saved by the editor after
 * the host itself.
 */
export function HostStatsTab({ form, updateForm }: HostEditorSectionProps) {
  const { t } = useTranslation();
  const switchShown = useToolSwitchShown("host-metrics", "metricsEnabled");
  const [newMount, setNewMount] = useState("");
  const [newMonitoredPath, setNewMonitoredPath] = useState("");
  const [newMonitoredLabel, setNewMonitoredLabel] = useState("");
  const bag = featureSettings(form, PLUGIN_ID);
  const settings = readHostMetricsSettings(bag);
  const { excludedMounts, monitoredMounts } = settings;
  const defaultsEditor = useIsDefaultsEditor();

  const patch = (values: Record<string, unknown>) =>
    updateForm(patchFeatureSettings(PLUGIN_ID, values));

  const addExcludedMount = () => {
    const value = newMount.trim();
    if (!value || excludedMounts.includes(value)) {
      setNewMount("");
      return;
    }
    patch({ excludedMounts: [...excludedMounts, value] });
    setNewMount("");
  };

  const addMonitoredMount = () => {
    const path = newMonitoredPath.trim();
    if (!path || monitoredMounts.some((entry) => entry.path === path)) return;
    patch({
      monitoredMounts: [
        ...monitoredMounts,
        { path, label: newMonitoredLabel.trim() || undefined },
      ],
    });
    setNewMonitoredPath("");
    setNewMonitoredLabel("");
  };

  return (
    <>
      <SectionCard
        title={t("hosts.metricsCollectionLabel")}
        icon={<ServerIcon className="size-icon" />}
      >
        <div className="flex flex-col gap-0 py-1">
          {switchShown ? (
            !settings.metricsEnabled && (
              <p className="text-normal text-fg-dim">
                {t("hostEditor.toolOff")}
              </p>
            )
          ) : (
            <SettingRow
              label={t("hosts.enableMetricsLabel")}
              description={t("hosts.enableMetricsDesc")}
              defaultKey="metricsEnabled"
            >
              <FakeSwitch
                checked={settings.metricsEnabled}
                onChange={(v) => patch({ metricsEnabled: v })}
              />
            </SettingRow>
          )}
          {settings.metricsEnabled && (
            <SettingRow
              label={t("hosts.useGlobalMetrics")}
              description={t("hosts.useGlobalMetricsDesc")}
              defaultKey="metricsInterval"
            >
              <FakeSwitch
                checked={settings.metricsInterval === null}
                onChange={(v) => patch({ metricsInterval: v ? null : 30 })}
              />
            </SettingRow>
          )}
          {settings.metricsEnabled && settings.metricsInterval !== null && (
            <SettingRow
              label={t("hosts.metricsIntervalS")}
              description={t("hosts.metricsIntervalDesc2")}
            >
              <Input
                type="number"
                value={settings.metricsInterval ?? 30}
                onChange={(e) =>
                  patch({ metricsInterval: Number(e.target.value) })
                }
                className="w-short-field h-control text-small text-end number-plain [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
            </SettingRow>
          )}
          {settings.metricsEnabled && (
            <SettingRow
              label={t("hosts.defaultMountLabel")}
              description={t("hosts.defaultMountDesc")}
              defaultKey="defaultMount"
            >
              <Input
                value={(bag?.defaultMount as string | undefined) ?? ""}
                placeholder={t("hosts.defaultMountPlaceholder")}
                onChange={(e) => patch({ defaultMount: e.target.value })}
                className="w-list h-control text-small font-mono"
              />
            </SettingRow>
          )}
        </div>
      </SectionCard>
      <SectionCard
        title={t("settings.host.failedLoginGroup")}
        icon={<ShieldIcon className="size-icon" />}
      >
        <div className="flex flex-col gap-0 py-1">
          <SettingRow
            label={t("settings.host.failedLoginAlert")}
            description={t("settings.host.failedLoginAlertDescription")}
          >
            <FakeSwitch
              checked={bag?.failedLoginAlert === true}
              onChange={(v) => patch({ failedLoginAlert: v })}
            />
          </SettingRow>
          {bag?.failedLoginAlert === true && (
            <>
              <SettingRow label={t("settings.host.failedLoginCount")}>
                <Input
                  type="number"
                  min={1}
                  max={1000}
                  value={(bag?.failedLoginCount as number | undefined) ?? 10}
                  onChange={(e) =>
                    patch({ failedLoginCount: Number(e.target.value) })
                  }
                  className="w-short-field h-control text-small text-end"
                />
              </SettingRow>
              <SettingRow label={t("settings.host.failedLoginMinutes")}>
                <Input
                  type="number"
                  min={1}
                  max={1440}
                  value={(bag?.failedLoginMinutes as number | undefined) ?? 10}
                  onChange={(e) =>
                    patch({ failedLoginMinutes: Number(e.target.value) })
                  }
                  className="w-short-field h-control text-small text-end"
                />
              </SettingRow>
            </>
          )}
        </div>
      </SectionCard>
      <SectionCard
        title={t("hosts.monitoredMountsLabel")}
        icon={<DatabaseIcon className="size-icon" />}
      >
        <div className="flex flex-col gap-3 py-3">
          <p className="flex items-center gap-1 text-small text-fg-dim">
            {t("hosts.monitoredMountsDesc")}
            <HostDefaultBadge settingKey="monitoredMounts" />
          </p>
          <div className="grid grid-cols-[1fr_0.7fr_auto] gap-2">
            <Input
              aria-label={t("hosts.monitoredMountPathPlaceholder")}
              className="h-control text-small"
              placeholder={t("hosts.monitoredMountPathPlaceholder")}
              value={newMonitoredPath}
              onChange={(e) => setNewMonitoredPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addMonitoredMount();
                }
              }}
            />
            <Input
              aria-label={t("hosts.monitoredMountLabelPlaceholder")}
              className="h-control text-small"
              placeholder={t("hosts.monitoredMountLabelPlaceholder")}
              value={newMonitoredLabel}
              onChange={(e) => setNewMonitoredLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addMonitoredMount();
                }
              }}
            />
            <AddButton
              className="px-2"
              onClick={addMonitoredMount}
              label={t("hosts.addMonitoredMount")}
            />
          </div>
          {monitoredMounts.map((entry) => (
            <div
              key={entry.path}
              className={`flex items-center gap-2 p-2 group ${kit.hoverFill} ${kit.lineBox}`}
            >
              <span className="min-w-0 flex-1 truncate font-mono text-small">
                {entry.path}
              </span>
              {entry.label && (
                <span className="truncate text-small text-fg-dim">
                  {entry.label}
                </span>
              )}
              <IconButton
                label={t("common.remove")}

                onClick={() =>
                  patch({
                    monitoredMounts: monitoredMounts.filter(
                      (mount) => mount.path !== entry.path,
                    ),
                  })
                }
              >
                <TrashIcon />
              </IconButton>
            </div>
          ))}
        </div>
      </SectionCard>
      <SectionCard
        title={t("hosts.excludedMountsLabel")}
        icon={<DatabaseIcon className="size-icon" />}
      >
        <div className="flex flex-col gap-3 py-3">
          <p className="flex items-center gap-1 text-small text-fg-dim">
            {t("hosts.excludedMountsDesc")}
            <HostDefaultBadge settingKey="excludedMounts" />
          </p>
          <div className="flex items-center gap-2">
            <Input
              aria-label={t("hosts.excludedMountsPlaceholder")}
              className="h-control text-small flex-1"
              placeholder={t("hosts.excludedMountsPlaceholder")}
              value={newMount}
              onChange={(e) => setNewMount(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addExcludedMount();
                }
              }}
            />
            <AddButton
              className="px-2"
              onClick={addExcludedMount}
              label={t("hosts.addExcludedMount")}
            />
          </div>
          {excludedMounts.length === 0 && (
            <div className="flex flex-col items-center justify-center py-4 text-fg-dim gap-1">
              <DatabaseIcon className="size-6" />
              <span className="text-small">
                {t("hosts.excludedMountsEmpty")}
              </span>
            </div>
          )}
          {excludedMounts.map((mount, i) => (
            <div
              key={`${mount}-${i}`}
              className={`flex items-center gap-2 p-2 group ${kit.hoverFill} ${kit.lineBox}`}
            >
              <span className="text-small flex-1 font-mono truncate">
                {mount}
              </span>
              <IconButton
                label={t("common.remove")}

                onClick={() =>
                  patch({
                    excludedMounts: excludedMounts.filter(
                      (_, idx) => idx !== i,
                    ),
                  })
                }
              >
                <TrashIcon />
              </IconButton>
            </div>
          ))}
        </div>
      </SectionCard>
      {!defaultsEditor && (
        <SectionCard
          title={t("hosts.visibleWidgets")}
          icon={<DashboardIcon className="size-icon" />}
        >
          <div className="flex flex-col gap-2 py-3">
            <p className="text-small text-fg-dim">
              {t("hosts.widgetsMovedToHostMetrics")}
            </p>
          </div>
        </SectionCard>
      )}
    </>
  );
}
