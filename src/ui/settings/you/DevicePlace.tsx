import type { TFunction } from "i18next";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Switch } from "@/components/switch";
import { ToolbarSelect } from "@/components/panel-layout";
import {
  canConfigureUpdates,
  desktopUpdates,
  useDesktopUpdate,
  type DesktopUpdateMode,
  type DesktopUpdateState,
} from "@/lib/desktop-updates";
import { invalidateServerStatusCache } from "@/lib/hosts-request-cache";
import { Advanced, Block, PlaceBody, SettingRow } from "../parts";

type Bridge = {
  invoke?: (channel: string, ...args: unknown[]) => Promise<unknown>;
};

interface DesktopSettings {
  defaultConnectionOrigin: "local" | "remote";
  closeToTray: boolean;
  hardwareAcceleration: boolean;
  /** Missing on a desktop app too old to keep web page logins. */
  keepWebLogins?: boolean;
  keepWebLoginsAvailable?: boolean;
}

function bridge(): Bridge | undefined {
  return (window as { electronAPI?: Bridge }).electronAPI;
}

function statusText(t: TFunction, state: DesktopUpdateState): string {
  const version = state.version;
  switch (state.status) {
    case "checking":
      return t("desktopUpdates.statusChecking");
    case "available":
      return t("desktopUpdates.statusAvailable", { version });
    case "downloading":
      return t("desktopUpdates.statusDownloading", {
        version,
        progress: state.progress ?? 0,
      });
    case "downloaded":
      return t("desktopUpdates.statusReady", { version });
    case "up-to-date":
      return t("desktopUpdates.statusUpToDate");
    case "error":
      return t("desktopUpdates.statusError");
    default:
      return t("desktopUpdates.statusIdle");
  }
}

export function DeviceUpdates() {
  const { t } = useTranslation();
  const state = useDesktopUpdate();
  const [busy, setBusy] = React.useState(false);
  if (!canConfigureUpdates(state)) return null;
  const updates = desktopUpdates();
  const run = async (action: () => Promise<unknown> | undefined) => {
    setBusy(true);
    try {
      await action();
    } catch {
      toast.error(t("settings.saveFailed"));
    } finally {
      setBusy(false);
    }
  };
  const modes: { value: DesktopUpdateMode; label: string }[] = [
    { value: "automatic", label: t("desktopUpdates.modeAutomatic") },
    { value: "prompt", label: t("desktopUpdates.modePrompt") },
    { value: "never", label: t("desktopUpdates.modeNever") },
  ];
  return (
    <SettingRow
      id="device.updates"
      label={t("desktopUpdates.mode")}
      hint={`${statusText(t, state)} | ${t("desktopUpdates.status", { version: state.currentVersion })}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <ToolbarSelect
          value={state.mode}
          disabled={busy}
          label={t("desktopUpdates.mode")}
          options={modes}
          onChange={(mode) => void run(() => updates?.setMode(mode))}
        />
        {state.status === "downloaded" ? (
          <Button variant="primary" onClick={() => void updates?.install()}>
            {t("desktopUpdates.restart")}
          </Button>
        ) : state.status === "available" && state.kind === "auto" ? (
          <Button
            disabled={busy}
            onClick={() => void run(() => updates?.download())}
          >
            {t("desktopUpdates.download")}
          </Button>
        ) : state.status === "available" && state.releaseUrl ? (
          <Button asChild>
            <a
              href={state.releaseUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("desktopUpdates.download")}
            </a>
          </Button>
        ) : (
          <Button
            disabled={
              busy ||
              state.status === "checking" ||
              state.status === "downloading"
            }
            onClick={() => void run(() => updates?.check())}
          >
            {t("desktopUpdates.checkNow")}
          </Button>
        )}
      </div>
    </SettingRow>
  );
}

/** Settings > This device: the desktop app on this computer. */
export default function DevicePlace() {
  const { t } = useTranslation();
  const [settings, setSettings] = React.useState<DesktopSettings | null>(null);

  React.useEffect(() => {
    bridge()
      ?.invoke?.("get-desktop-settings")
      .then((saved) => {
        const value = (saved ?? {}) as Partial<DesktopSettings>;
        setSettings({
          defaultConnectionOrigin:
            value.defaultConnectionOrigin === "remote" ? "remote" : "local",
          closeToTray: value.closeToTray !== false,
          hardwareAcceleration: value.hardwareAcceleration !== false,
          ...(typeof value.keepWebLogins === "boolean"
            ? {
                keepWebLogins: value.keepWebLogins,
                keepWebLoginsAvailable: value.keepWebLoginsAvailable !== false,
              }
            : {}),
        });
      })
      .catch(() => setSettings(null));
  }, []);

  const change = async <K extends keyof DesktopSettings>(
    key: K,
    next: DesktopSettings[K],
  ) => {
    const before = settings;
    setSettings((current) => (current ? { ...current, [key]: next } : current));
    try {
      const result = (await bridge()?.invoke?.("save-desktop-settings", {
        [key]: next,
      })) as { success?: boolean } | undefined;
      if (result?.success === false) throw new Error("Not saved");
      if (key === "defaultConnectionOrigin") {
        invalidateServerStatusCache();
        window.dispatchEvent(new CustomEvent("hosts:refresh"));
      }
    } catch {
      setSettings(before);
      toast.error(t("settings.saveFailed"));
    }
  };

  return (
    <PlaceBody>
      <Block title={t("settings.place.device")}>
        <DeviceUpdates />
        {settings && (
          <>
            <SettingRow
              id="device.connectFrom"
              label={t("settings.device.connectFrom")}
              hint={t("settings.device.connectFromHint")}
            >
              <ToolbarSelect
                value={settings.defaultConnectionOrigin}
                label={t("settings.device.connectFrom")}
                options={[
                  { value: "local", label: t("settings.device.fromHere") },
                  { value: "remote", label: t("settings.device.fromServer") },
                ]}
                onChange={(origin) =>
                  void change("defaultConnectionOrigin", origin)
                }
              />
            </SettingRow>
            <SettingRow
              id="device.closeToTray"
              label={t("settings.device.closeToTray")}
              hint={t("settings.device.closeToTrayHint")}
            >
              <Switch
                checked={settings.closeToTray}
                onCheckedChange={(on) => void change("closeToTray", on)}
              />
            </SettingRow>
            <Advanced>
              <SettingRow
                id="device.hardwareAcceleration"
                label={t("settings.device.hardwareAcceleration")}
                hint={t("settings.device.hardwareAccelerationHint")}
              >
                <Switch
                  checked={settings.hardwareAcceleration}
                  onCheckedChange={(on) =>
                    void change("hardwareAcceleration", on)
                  }
                />
              </SettingRow>
              {settings.keepWebLogins !== undefined && (
                <SettingRow
                  id="device.keepWebLogins"
                  label={t("settings.device.keepWebLogins")}
                  hint={
                    settings.keepWebLoginsAvailable
                      ? t("settings.device.keepWebLoginsHint")
                      : t("settings.device.keepWebLoginsUnavailable")
                  }
                >
                  <Switch
                    checked={settings.keepWebLogins}
                    disabled={!settings.keepWebLoginsAvailable}
                    onCheckedChange={(on) => void change("keepWebLogins", on)}
                  />
                </SettingRow>
              )}
            </Advanced>
          </>
        )}
      </Block>
    </PlaceBody>
  );
}
