import { runVisibleInterval } from "@/lib/visible-interval";
import { useCallback, useEffect, useState } from "react";
import { usePermission, usePluginApi, useTranslation } from "@/app-api";
import { cn } from "@/lib/utils";
import { kit } from "@/components/kit-looks";
import type { HostContainerSummary } from "./DockerHostsCard";

const POLL_MS = 60_000;

/** Container counts for one host, on the host page. */
export function DockerHostTile({
  hostId,
  isVisible = true,
}: {
  hostId: number;
  isVisible?: boolean;
}) {
  const { t } = useTranslation();
  const allowed = usePermission("use");
  const api = usePluginApi();
  const [row, setRow] = useState<HostContainerSummary | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<HostContainerSummary[]>("/summary", {
        params: { hostId },
      });
      setRow(data[0] ?? null);
    } catch {
      setRow(null);
    }
  }, [api, hostId]);

  useEffect(() => {
    if (!isVisible || !allowed) return;
    void load();
    return runVisibleInterval(() => void load(), POLL_MS);
  }, [isVisible, allowed, load]);

  if (!allowed) return null;
  if (!row || row.error) {
    return <p className="p-3 text-small text-fg-dim">{t("tile.empty")}</p>;
  }
  const counts = [
    { label: t("tile.running"), value: row.running, warn: false },
    { label: t("tile.stopped"), value: row.stopped, warn: false },
    {
      label: t("tile.unhealthy"),
      value: row.unhealthy,
      warn: row.unhealthy > 0,
    },
  ];
  return (
    <dl className={cn("grid grid-cols-3", kit.linesBetweenX)}>
      {counts.map((count) => (
        <div
          key={count.label}
          className="flex min-w-0 flex-col gap-1 px-3 py-2"
        >
          <dt className="truncate text-small text-fg-dim">{count.label}</dt>
          <dd
            className={cn(
              "text-title font-strong tabular-nums",
              count.warn && "text-warn",
            )}
          >
            {count.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
