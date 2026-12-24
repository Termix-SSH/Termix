import "@/i18n/parts/own-settings";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Segmented } from "@/components/panel-layout";
import { useConfirm } from "@/components/surface/surface-scope";
import { useUiPreferencesContext } from "@/contexts/UiPreferencesContext";
import { isElectron } from "@/lib/electron";
import { getUserInfo, type LinkedAccountInfo } from "@/main-axios";
import { shell } from "@/plugin-host/shell-bridge";
import { useHostSidebarPreferences } from "@/sidebar/tree/hooks/useHostSidebarPreferences";
import { Advanced, Block, PlaceBody, SettingRow } from "../parts";
import { useSettings } from "../context";
import {
  resetLocalSettings,
  switchStorageMode,
  type StorageMode,
} from "./storage-mode";

/** Settings > Sync: where personal settings live and the sync page. */
export default function SyncPlace() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const { userPrefs, onPrefsChange, viewer, go } = useSettings();
  const uiPrefs = useUiPreferencesContext();
  const { update: updateSidebar } = useHostSidebarPreferences();
  const [mode, setMode] = React.useState<StorageMode>(
    userPrefs?.storageMode === "cloud" ? "cloud" : "local",
  );
  const [linked, setLinked] = React.useState<
    LinkedAccountInfo | null | undefined
  >(() => (isElectron() ? undefined : null));

  React.useEffect(() => {
    if (!isElectron()) return;
    getUserInfo()
      .then((info) => setLinked(info.linked ?? null))
      .catch(() => setLinked(null));
  }, []);

  // The account copy needs a server: an unlinked desktop keeps settings here.
  const canUseAccount = !isElectron() || !!linked;
  React.useEffect(() => {
    if (linked === null && isElectron() && mode === "cloud") {
      setMode("local");
      onPrefsChange?.({ storageMode: "local" });
    }
  }, [linked, mode, onPrefsChange]);

  const changeMode = (next: StorageMode) => {
    setMode(next);
    onPrefsChange?.({ storageMode: next });
    void switchStorageMode(next);
  };

  const reset = async () => {
    const ok = await confirm({
      title: t("settings.sync.resetLocal"),
      description: t("settings.sync.resetConfirm"),
      confirmLabel: t("settings.sync.reset"),
      destructive: true,
    });
    if (!ok) return;
    resetLocalSettings(mode);
    updateSidebar((prev) => ({
      ...prev,
      display: {
        ...prev.display,
        showTags: true,
        trayTrigger: "hover",
        density: "comfortable",
        statusColorScheme: "accent",
      },
    }));
    uiPrefs?.setPreset("balanced");
    uiPrefs?.clearAllOverrides();
    toast.success(t("settings.sync.resetDone"));
  };

  return (
    <PlaceBody>
      <Block title={t("settings.place.sync")}>
        {isElectron() ? (
          <SettingRow
            id="sync.accounts"
            label={t("settings.sync.accounts")}
            hint={t("settings.sync.accountsHint")}
          >
            <Button onClick={() => shell.openRailView("sync")}>
              {linked ? t("settings.sync.manage") : t("settings.sync.open")}
            </Button>
          </SettingRow>
        ) : viewer.isAdmin && viewer.has("sync.sites") ? (
          <SettingRow id="sync.accounts" label={t("settings.data.sync")}>
            <Button onClick={() => go("data")}>
              {t("settings.sync.open")}
            </Button>
          </SettingRow>
        ) : null}
        <Advanced>
          {canUseAccount && (
            <SettingRow
              id="sync.storageMode"
              label={t("settings.sync.storageMode")}
              hint={t("settings.sync.storageModeHint")}
            >
              <Segmented
                value={mode}
                onChange={changeMode}
                options={[
                  { value: "local", label: t("settings.sync.storageLocal") },
                  { value: "cloud", label: t("settings.sync.storageCloud") },
                ]}
              />
            </SettingRow>
          )}
          <SettingRow
            id="sync.resetLocal"
            label={t("settings.sync.resetLocal")}
            hint={t("settings.sync.resetLocalHint")}
          >
            <Button variant="danger" onClick={() => void reset()}>
              {t("settings.sync.reset")}
            </Button>
          </SettingRow>
        </Advanced>
      </Block>
    </PlaceBody>
  );
}
