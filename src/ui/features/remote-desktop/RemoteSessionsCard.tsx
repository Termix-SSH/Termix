import { formatDateTime } from "@/lib/format";
import { runVisibleInterval } from "@/lib/visible-interval";
import { useCallback, useEffect, useState } from "react";
import {
  useHosts,
  usePermission,
  usePluginApi,
  useTabs,
  useTranslation,
  type DashboardCardProps,
} from "@/app-api";
import { List, ListBadge, ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import { DeviceDesktopIcon } from "@/components/icons";

interface LiveRow {
  id: string;
  hostId: number;
  hostName: string;
  protocol: string;
  openedAt: number;
}

const POLL_MS = 30_000;

/** Dashboard card: the remote desktop sessions open on the server for this user. */
export function RemoteSessionsCard({ isVisible }: DashboardCardProps) {
  const { t } = useTranslation();
  const allowed = usePermission("sessions");
  const api = usePluginApi();
  const tabs = useTabs();
  const { hosts } = useHosts();
  const [rows, setRows] = useState<LiveRow[] | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<LiveRow[]>("/live-sessions");
      setRows(data);
    } catch {
      setRows([]);
    }
  }, [api]);

  useEffect(() => {
    if (!isVisible || !allowed) return;
    void load();
    return runVisibleInterval(() => void load(), POLL_MS);
  }, [isVisible, allowed, load]);

  if (!allowed) return null;
  if (!rows) {
    return <LoadingState compact label={t("card.loading")} />;
  }

  return (
    <List
      fill
      empty={<p className="p-3 text-small text-fg-dim">{t("card.empty")}</p>}
    >
      {rows.map((row, index) => {
        const host = hosts.find((h) => Number(h.id) === row.hostId);
        return (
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
        );
      })}
    </List>
  );
}
