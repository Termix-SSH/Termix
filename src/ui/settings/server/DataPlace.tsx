import { useTranslation } from "react-i18next";
import { PlaceFields } from "../PlaceFields";
import { DiskSpaceLine } from "./DiskSpaceLine";
import { Block, PlaceBody } from "../parts";
import { ServerBackup } from "./ServerBackup";
import { TrashDays } from "./TrashDays";

/** Settings > Data: full backups of the server, the trash, then what features keep. */
export default function DataPlace() {
  const { t } = useTranslation();
  return (
    <PlaceBody>
      <DiskSpaceLine />
      <ServerBackup />
      <Block title={t("hostsPage.trash")}>
        <TrashDays />
      </Block>
      <PlaceFields place="data" />
    </PlaceBody>
  );
}
