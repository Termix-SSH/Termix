import { useEffect, useState } from "react";
import { FleetCount } from "@/dashboard/core-cards";
import { useTranslation } from "@/app-api";
import { getTunnelStatuses } from "./api";

/** The dashboard's "active tunnels" counter; a click opens the tunnels tab. */
export function ActiveTunnelsCounter({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  const [count, setCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getTunnelStatuses()
      .then((statuses) => {
        if (cancelled) return;
        setCount(
          Object.values(statuses ?? {}).filter(
            (status) =>
              (status as { status?: string })?.status?.toUpperCase() ===
              "CONNECTED",
          ).length,
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <FleetCount
      label={t("tunnels.activeTunnels")}
      value={count}
      onClick={onOpen}
    />
  );
}
