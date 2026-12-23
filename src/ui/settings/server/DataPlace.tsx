import { PlaceFields } from "../PlaceFields";
import { PlaceBody } from "../parts";
import { ServerBackup } from "./ServerBackup";

/** Settings > Data: full backups of the server, then what features keep. */
export default function DataPlace() {
  return (
    <PlaceBody>
      <ServerBackup />
      <PlaceFields place="data" />
    </PlaceBody>
  );
}
