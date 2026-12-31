import { formatTime } from "@/lib/format";
import { useTranslation } from "react-i18next";
import type { TabHandle } from "@/app-api";
import { Facts } from "@/components/facts";
import { LoadingState } from "@/components/loading-state";
import { connectionRows } from "./connection-rows";
import { ConnectionValue } from "./ConnectionValue";
import { useConnectionDetails } from "./use-connection-details";

const PURPOSE_KEYS: Record<string, string> = {
  terminal: "connectionDetails.purpose.terminal",
  "file-manager": "connectionDetails.purpose.files",
  "file-transfer": "connectionDetails.purpose.files",
  metrics: "connectionDetails.purpose.metrics",
  tunnel: "connectionDetails.purpose.tunnel",
  docker: "connectionDetails.purpose.docker",
  "docker-console": "connectionDetails.purpose.docker",
};

function purposeText(t: (key: string) => string, purpose: string): string {
  return PURPOSE_KEYS[purpose] ? t(PURPOSE_KEYS[purpose]) : purpose;
}

/** The open connections to one host, for its Overview. */
export function ConnectionDetailsCard({
  hostId,
  handles,
}: {
  hostId: number;
  handles: Array<TabHandle | null>;
}) {
  const { t } = useTranslation();
  const { connections, loading } = useConnectionDetails(handles, hostId);
  if (loading) return <LoadingState compact />;
  if (!connections.length) {
    return (
      <p className="flex min-h-row items-center px-3 text-fg-dim">
        {t("connectionDetails.none")}
      </p>
    );
  }
  return (
    <>
      {connections.map((details, index) => (
        <Facts
          key={details.id}
          endLine={index < connections.length - 1}
          facts={[
            {
              key: "openedBy",
              label: t("connectionDetails.openedBy"),
              value: (
                <span className="whitespace-normal">
                  {t("connectionDetails.openedValue", {
                    purpose: purposeText(t, details.purpose),
                    time: formatTime(details.since, { seconds: true }),
                  })}
                </span>
              ),
            },
            ...connectionRows(t, details).map((row) => ({
              key: row.key,
              label: row.label,
              value: <ConnectionValue row={row} />,
            })),
          ]}
        />
      ))}
    </>
  );
}
