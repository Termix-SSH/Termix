import "@/i18n/parts/server-place-settings";
import { useTranslation } from "react-i18next";
import { getScanSettings, setScanSettings } from "@/api/host-scan-api";
import { ServerSwitch } from "../parts";

/** Whether Find on network may reach addresses outside private ranges. */
export function ScanPublic() {
  const { t } = useTranslation();
  return (
    <ServerSwitch
      id="security.scanPublic"
      label={t("settings.security.scanPublic")}
      hint={t("settings.security.scanPublicHint")}
      load={() => getScanSettings().then((state) => state.allowPublic)}
      save={(on) => setScanSettings(on)}
    />
  );
}
