import { useEffect, useState } from "react";
import { FakeSwitch, SettingRow } from "@/components/section-card";
import { isElectron } from "@/lib/electron";
import { useTranslation } from "@/app-api";
import { toast } from "sonner";

type DesktopBridge = {
  invoke?: (channel: string, ...args: unknown[]) => Promise<unknown>;
};

type Settings = {
  closeToTray: boolean;
  hardwareAcceleration: boolean;
  /** Undefined on a desktop app too old to keep web page logins. */
  keepWebLogins?: boolean;
  keepWebLoginsAvailable?: boolean;
};
type Key = "closeToTray" | "hardwareAcceleration" | "keepWebLogins";

function bridge(): DesktopBridge | undefined {
  return (window as { electronAPI?: DesktopBridge }).electronAPI;
}

/** Desktop only: what closing the window does, and GPU use. */
export function DesktopAppSettings() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<Settings | null>(null);

  useEffect(() => {
    if (!isElectron()) return;
    bridge()
      ?.invoke?.("get-desktop-settings")
      .then((saved) => {
        const value = (saved ?? {}) as Partial<Settings>;
        setSettings({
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

  if (!isElectron() || settings === null) return null;

  const change = async (key: Key, next: boolean) => {
    setSettings((current) => (current ? { ...current, [key]: next } : current));
    try {
      const result = (await bridge()?.invoke?.("save-desktop-settings", {
        [key]: next,
      })) as { success?: boolean } | undefined;
      if (result?.success === false) throw new Error("Not saved");
    } catch {
      setSettings((current) =>
        current ? { ...current, [key]: !next } : current,
      );
      toast.error(t("newUi.sidebar.userProfile.closeToTraySaveFailed"));
    }
  };

  return (
    <>
      <SettingRow
        label={t("newUi.sidebar.userProfile.closeToTray")}
        description={t("newUi.sidebar.userProfile.closeToTrayDesc")}
      >
        <FakeSwitch
          checked={settings.closeToTray}
          onChange={(next) => void change("closeToTray", next)}
        />
      </SettingRow>
      {settings.keepWebLogins !== undefined && (
        <SettingRow
          label={t("newUi.sidebar.userProfile.keepWebLogins")}
          description={
            settings.keepWebLoginsAvailable
              ? t("newUi.sidebar.userProfile.keepWebLoginsDesc")
              : t("newUi.sidebar.userProfile.keepWebLoginsUnavailable")
          }
        >
          <FakeSwitch
            checked={settings.keepWebLogins}
            disabled={!settings.keepWebLoginsAvailable}
            onChange={(next) => void change("keepWebLogins", next)}
          />
        </SettingRow>
      )}
      <SettingRow
        label={t("newUi.sidebar.userProfile.hardwareAcceleration")}
        description={t("newUi.sidebar.userProfile.hardwareAccelerationDesc")}
      >
        <FakeSwitch
          checked={settings.hardwareAcceleration}
          onChange={(next) => void change("hardwareAcceleration", next)}
        />
      </SettingRow>
    </>
  );
}
