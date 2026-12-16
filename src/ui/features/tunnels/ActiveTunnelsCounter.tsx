import { useEffect, useState } from "react";
import { ArrowSwitchIcon } from "@/components/icons";
import { RowButton } from "@/components/list-row";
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
    <RowButton onClick={onOpen}>
      <ArrowSwitchIcon className="size-icon shrink-0 text-fg-dim" />
      <span className="font-strong">{count}</span>
      <span className="text-fg-dim">{t("tunnels.activeTunnels")}</span>
    </RowButton>
  );
}
