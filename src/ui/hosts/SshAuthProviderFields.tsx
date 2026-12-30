import { useCallback, useEffect, useRef, useState } from "react";
import { SettingsFieldRow } from "@/settings/SettingsFields";
import {
  getPluginHostSettings,
  updatePluginHostSettings,
  PluginSettingsValidationError,
} from "@/api/plugins-api";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import type { PluginSettingsField } from "@/../backend/plugins/sdk/manifest";

import { kit } from "@/components/kit-looks";
/**
 * Fields an SSH auth type declares, for a plugin that did not register its
 * own editor. They are the plugin's host settings (so the plugin reads them
 * with ctx.settings.getHost), which means a host must be saved first.
 */
export function SshAuthProviderFields({
  pluginId,
  hostId,
  fields,
}: {
  pluginId: string;
  hostId: number | null | undefined;
  fields: PluginSettingsField[];
}) {
  const { t } = useTranslation();
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Every field changed since the last save, so a quick edit to a second
  // field does not drop the first one.
  const pending = useRef<Record<string, unknown>>({});

  const flush = useCallback(
    (targetPlugin: string, targetHost: number) => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = null;
      const changes = pending.current;
      pending.current = {};
      const keys = Object.keys(changes);
      if (keys.length === 0) return;
      updatePluginHostSettings(targetPlugin, targetHost, changes)
        .then(() =>
          setErrors((prev) => {
            const next = { ...prev };
            for (const key of keys) next[key] = "";
            return next;
          }),
        )
        .catch((error) => {
          if (error instanceof PluginSettingsValidationError) {
            setErrors((prev) => ({ ...prev, ...error.errors }));
          } else {
            toast.error(t("settings.pluginSettingsSaveFailed"));
          }
        });
    },
    [t],
  );

  useEffect(() => {
    if (!hostId) return;
    let cancelled = false;
    getPluginHostSettings(pluginId, hostId)
      .then((loaded) => {
        if (!cancelled) setValues(loaded);
      })
      .catch(() => {
        if (!cancelled) toast.error(t("settings.pluginSettingsLoadFailed"));
      });
    return () => {
      cancelled = true;
      // Saves what was typed before the editor closed or switched host.
      flush(pluginId, hostId);
    };
  }, [pluginId, hostId, flush, t]);

  if (!hostId) {
    return (
      <p className="text-small text-fg-dim">{t("hosts.authFieldsAfterSave")}</p>
    );
  }

  const setValue = (key: string, value: unknown) => {
    const next = { ...values, [key]: value };
    setValues(next);
    pending.current = { ...pending.current, [key]: value };
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => flush(pluginId, hostId), 400);
  };

  return (
    <div className={`flex flex-col gap-3 pt-3 ${kit.lineTop}`}>
      {fields.map((field) => (
        <SettingsFieldRow
          key={field.key}
          pluginId={pluginId}
          field={field}
          values={values}
          setValue={setValue}
          running
          error={errors[field.key] || undefined}
        />
      ))}
    </div>
  );
}
