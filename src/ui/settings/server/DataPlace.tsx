import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { useSettings } from "../context";
import { PlaceFields } from "../PlaceFields";
import { Block, PlaceBody, SettingRow } from "../parts";

/**
 * Settings > Data. A full backup is the same export and import as in
 * Account > Your data, so this only points there.
 */
export default function DataPlace() {
  const { t } = useTranslation();
  const { go } = useSettings();
  return (
    <PlaceBody>
      <Block title={t("settings.place.data")}>
        <SettingRow
          id="data.backup"
          label={t("settings.data.backup")}
          hint={t("settings.data.backupHint")}
        >
          <Button onClick={() => go("account", "account.yourData")}>
            {t("settings.data.openYourData")}
          </Button>
        </SettingRow>
      </Block>
      <PlaceFields place="data" />
    </PlaceBody>
  );
}
