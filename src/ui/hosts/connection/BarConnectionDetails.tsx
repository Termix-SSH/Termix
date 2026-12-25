import { useTranslation } from "react-i18next";
import type { TabHandle } from "@/app-api";
import { BarMenuFacts, BarMenuLabel, BarMenuLine } from "@/components/bar-menu";
import { connectionRows } from "./connection-rows";
import { ConnectionValue } from "./ConnectionValue";
import { useConnectionDetails } from "./use-connection-details";

/** What the front terminal's connection agreed on, in the connection menu. */
export function BarConnectionDetails({ handle }: { handle: TabHandle }) {
  const { t } = useTranslation();
  const { connections } = useConnectionDetails([handle]);
  const details = connections[0];
  if (!details) return null;
  return (
    <>
      <BarMenuLine />
      <BarMenuLabel>{t("connectionDetails.title")}</BarMenuLabel>
      <BarMenuFacts
        facts={connectionRows(t, details).map((row) => ({
          label: row.label,
          value: <ConnectionValue row={row} />,
        }))}
      />
    </>
  );
}
