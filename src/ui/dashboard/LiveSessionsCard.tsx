import { runVisibleInterval } from "@/lib/visible-interval";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useHosts, usePermission, usePluginApi, useTabs } from "@/app-api";
import { List } from "@/components/list";
import { LoadingState } from "@/components/loading-state";

const POLL_MS = 30_000;

type Host = ReturnType<typeof useHosts>["hosts"][number];

/**
 * The body of a dashboard card that lists what a feature has open on the server
 * for this user, one row each.
 */
export function LiveSessionsCard<Row extends { hostId: number }>({
  path,
  isVisible,
  loadingLabel,
  emptyLabel,
  children,
}: {
  path: string;
  isVisible: boolean;
  loadingLabel: string;
  emptyLabel: string;
  children: (
    row: Row,
    host: Host | undefined,
    tabs: ReturnType<typeof useTabs>,
  ) => ReactNode;
}) {
  const allowed = usePermission("sessions");
  const api = usePluginApi();
  const tabs = useTabs();
  const { hosts } = useHosts();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const { t } = useTranslation();

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<Row[]>(path);
      setRows(data);
      setFailed(false);
    } catch {
      // A missed poll keeps the last list.
      setFailed(true);
    }
  }, [api, path]);

  useEffect(() => {
    if (!isVisible || !allowed) return;
    void load();
    return runVisibleInterval(() => void load(), POLL_MS);
  }, [isVisible, allowed, load]);

  if (!allowed) return null;
  if (!rows && failed) {
    return (
      <p role="alert" className="p-3 text-small text-fg-dim">
        {t("dashboard.listLoadFailed")}
      </p>
    );
  }
  if (!rows) {
    return <LoadingState compact label={loadingLabel} />;
  }

  return (
    <List
      fill
      empty={<p className="p-3 text-small text-fg-dim">{emptyLabel}</p>}
    >
      {rows.map((row) =>
        children(
          row,
          hosts.find((h) => Number(h.id) === row.hostId),
          tabs,
        ),
      )}
    </List>
  );
}
