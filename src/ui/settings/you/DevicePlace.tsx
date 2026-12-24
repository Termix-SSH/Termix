import { hostsChanged } from "@/lib/change-events";
import type { TFunction } from "i18next";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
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
import { AppLockBlock } from "./AppLockBlock";
import { WebDeviceRows } from "./WebDeviceRows";
import { isElectron } from "@/lib/electron";
import { DeviceSystemAdvanced, DeviceSystemRows } from "./DeviceSystemRows";
import { useSystemSettings } from "@/settings/you/use-system-settings";
import { desktopBridge } from "@/lib/desktop-bridge";
import type { DesktopPageSettings } from "@/types/desktop-bridge";

const LINK_SETTINGS = [
  { key: "openSshLinks", name: "SSH" },
  { key: "openRdpLinks", name: "RDP" },
  { key: "openVncLinks", name: "VNC" },
] as const;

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

/**
 * Settings > This device: this browser or phone, or the desktop app on this
 * computer.
 */
export default function DevicePlace() {
  const { t } = useTranslation();
  const [settings, setSettings] = React.useState<DesktopPageSettings | null>(
    null,
  );

  const system = useSystemSettings();

  React.useEffect(() => {
    desktopBridge()
      ?.invoke?.("get-desktop-settings")
      .then((saved) => setSettings(saved ?? null))
      .catch(() => setSettings(null));
  }, []);

  const change = async <K extends keyof DesktopPageSettings>(
    key: K,
    next: DesktopPageSettings[K],
  ) => {
    const before = settings;
    setSettings((current) => (current ? { ...current, [key]: next } : current));
    try {
      const result = await desktopBridge()?.invoke?.("save-desktop-settings", {
        [key]: next,
      });
      if (result?.success === false) throw new Error("Not saved");
      if (result?.pickInSystem) toast(t("settings.device.pickInSystem"));
      if (key === "defaultConnectionOrigin") {
        invalidateServerStatusCache();
        hostsChanged.notify();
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
        {!isElectron() && <WebDeviceRows />}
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
            <DeviceSystemRows {...system} />
            <Advanced>
              <DeviceSystemAdvanced {...system} />
              <SettingRow
                id="device.openLinks"
                label={t("settings.device.openLinks")}
                hint={t("settings.device.openLinksHint")}
              >
                <div className="flex flex-wrap items-center gap-4">
                  {LINK_SETTINGS.map(({ key, name }) => (
                    <label
                      key={key}
                      className="flex min-h-control items-center gap-2 pointer-coarse:min-h-touch"
                    >
                      <Checkbox
                        checked={settings[key] === true}
                        onCheckedChange={(on) => void change(key, on === true)}
                      />
                      {name}
                    </label>
                  ))}
                </div>
              </SettingRow>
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
            </Advanced>
          </>
        )}
      </Block>
      {desktopBridge() && <AppLockBlock />}
    </PlaceBody>
  );
}
