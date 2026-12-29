import { formatDateTime } from "@/lib/format";
import { useTranslation, type DashboardCardProps } from "@/app-api";
import { ListBadge, ListRow } from "@/components/list";
import { DeviceDesktopIcon } from "@/components/icons";
import { LiveSessionsCard } from "@/dashboard/LiveSessionsCard";

interface LiveRow {
  id: string;
  hostId: number;
  hostName: string;
  protocol: string;
  openedAt: number;
}

/** Dashboard card: the remote desktop sessions open on the server for this user. */
export function RemoteSessionsCard({ isVisible }: DashboardCardProps) {
  const { t } = useTranslation();
  return (
    <LiveSessionsCard<LiveRow>
      path="/live-sessions"
      isVisible={isVisible}
      loadingLabel={t("card.loading")}
      emptyLabel={t("card.empty")}
    >
      {(row, host, tabs) => (
        <ListRow
          key={row.id}
          tone="success"
          icon={<DeviceDesktopIcon />}
          title={host?.name || row.hostName}
          badges={<ListBadge>{row.protocol.toUpperCase()}</ListBadge>}
          meta={formatDateTime(row.openedAt)}
          onClick={() =>
            host &&
            tabs.openTab(host, row.protocol === "ard" ? "vnc" : row.protocol)
          }
        />
      )}
    </LiveSessionsCard>
  );
}
