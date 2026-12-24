import "@/i18n/parts/device-system";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { Input } from "@/components/input";
import { Switch } from "@/components/switch";
import { desktopBridge } from "@/lib/desktop-bridge";
import type {
  DesktopSystemChanges,
  DesktopSystemFeatures,
} from "@/types/desktop-bridge";
import { SettingRow } from "../parts";
import { acceleratorOf } from "./accelerator";

function ShortcutField({
  keys,
  onChange,
}: {
  keys: string;
  onChange: (keys: string) => void;
}) {
  const { t } = useTranslation();
  const mac = /Mac/.test(navigator.userAgent);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        readOnly
        data-keybinding-recorder
        aria-label={t("deviceSystem.shortcut")}
        className="min-w-0 flex-1 font-mono"
        value={keys.replaceAll("+", " + ")}
        placeholder={t("deviceSystem.shortcutPlaceholder")}
        onKeyDown={(event) => {
          // Tab alone and Escape still leave the field.
          if (event.key === "Escape") return event.currentTarget.blur();
          const pressed = acceleratorOf(event.nativeEvent, mac);
          if (!pressed) return;
          event.preventDefault();
          event.stopPropagation();
          onChange(pressed);
        }}
      />
      {keys && (
        <Button onClick={() => onChange("")}>
          {t("deviceSystem.shortcutClear")}
        </Button>
      )}
    </div>
  );
}

export interface SystemSettings {
  features: DesktopSystemFeatures | null;
  change: (changes: DesktopSystemChanges) => Promise<void>;
}

/** What the desktop app's system features do on this computer. */
export function useSystemSettings(): SystemSettings {
  const { t } = useTranslation();
  const [features, setFeatures] = React.useState<DesktopSystemFeatures | null>(
    null,
  );

  React.useEffect(() => {
    desktopBridge()
      ?.system?.get()
      .then(setFeatures)
      .catch(() => setFeatures(null));
  }, []);

  const change = async (changes: DesktopSystemChanges) => {
    try {
      const next = await desktopBridge()?.system?.set(changes);
      if (next) setFeatures(next);
    } catch {
      toast.error(t("settings.saveFailed"));
    }
  };
  return { features, change };
}

/** Notifications and start at login. */
export function DeviceSystemRows({ features, change }: SystemSettings) {
  const { t } = useTranslation();
  if (!features) return null;
  const { notifications, startAtLogin } = features;

  return (
    <>
      {notifications.supported && (
        <SettingRow
          id="device.notifications"
          label={t("deviceSystem.notifications")}
          hint={t("deviceSystem.notificationsHint")}
        >
          <Switch
            checked={notifications.on}
            onCheckedChange={(on) => void change({ notifications: on })}
          />
        </SettingRow>
      )}
      {startAtLogin.supported && (
        <SettingRow
          id="device.startAtLogin"
          label={t("deviceSystem.startAtLogin")}
          hint={
            startAtLogin.blocked === "system"
              ? t("deviceSystem.turnedOffBySystem")
              : startAtLogin.blocked === "approval"
                ? t("deviceSystem.needsApproval")
                : t("deviceSystem.startAtLoginHint")
          }
        >
          <div className="flex flex-wrap items-center gap-4">
            <Switch
              aria-label={t("deviceSystem.startAtLogin")}
              checked={startAtLogin.on}
              onCheckedChange={(on) => void change({ startAtLogin: on })}
            />
            {startAtLogin.on && (
              <label className="flex min-h-control items-center gap-2 pointer-coarse:min-h-touch">
                <Checkbox
                  checked={startAtLogin.inTray}
                  onCheckedChange={(on) =>
                    void change({ startInTray: on === true })
                  }
                />
                {t("deviceSystem.startInTray")}
              </label>
            )}
          </div>
        </SettingRow>
      )}
    </>
  );
}

/** The jump list or Dock menu and the global shortcut. */
export function DeviceSystemAdvanced({ features, change }: SystemSettings) {
  const { t } = useTranslation();
  if (!features) return null;
  const { hostShortcuts, quickTerminal } = features;
  const dock = hostShortcuts?.kind === "dock";

  return (
    <>
      {hostShortcuts && (
        <SettingRow
          id="device.hostShortcuts"
          label={t(dock ? "deviceSystem.dockMenu" : "deviceSystem.jumpList")}
          hint={t(
            dock ? "deviceSystem.dockMenuHint" : "deviceSystem.jumpListHint",
          )}
        >
          <Switch
            checked={hostShortcuts.on}
            onCheckedChange={(on) => void change({ hostShortcuts: on })}
          />
        </SettingRow>
      )}
      <SettingRow
        id="device.shortcut"
        label={t("deviceSystem.shortcut")}
        hint={
          quickTerminal.state === "taken"
            ? t("deviceSystem.shortcutTaken")
            : t("deviceSystem.shortcutHint")
        }
      >
        <ShortcutField
          keys={quickTerminal.keys}
          onChange={(keys) => void change({ quickTerminalKeys: keys })}
        />
      </SettingRow>
    </>
  );
}
