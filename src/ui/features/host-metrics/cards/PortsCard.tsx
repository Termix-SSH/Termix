import { useCardSettings } from "../card-settings";
import { MetricCard } from "@/components/metric-card";
import { PanelSearch } from "@/components/panel-layout";
import { Select2 } from "@/components/select2";
import {
  type ServerMetrics,
  type ListeningPort,
} from "../../../../types/host-metrics/metrics.js";
import { useMemo, useState } from "react";
import { PlugIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";

import { kit } from "@/components/kit-looks";
function formatAddress(addr: string) {
  return addr === "0.0.0.0" || addr === "*" || addr === "::" ? "*" : addr;
}

function PortRow({ port }: { port: ListeningPort }) {
  const settings = useCardSettings();
  return (
    <div
      className={`grid ${settings.showDetails === false ? "grid-cols-[3.5rem_3rem_1fr]" : "grid-cols-[3.5rem_3rem_1fr_4rem]"} gap-2 overflow-hidden py-1 font-mono text-small last:border-0 ${kit.lineBottom}`}
    >
      <span className="truncate font-strong text-accent">{port.localPort}</span>
      <span className="truncate text-fg-dim">
        {port.protocol.toUpperCase()}
      </span>
      <span className="truncate font-strong">
        {port.process ?? (port.pid ? `PID:${port.pid}` : "-")}
      </span>
      {settings.showDetails !== false && (
        <span className="truncate text-right text-fg-dim">
          {formatAddress(port.localAddress)}
        </span>
      )}
    </div>
  );
}

export function PortsCard({ metrics }: { metrics: ServerMetrics | null }) {
  const { t } = useTranslation();
  const settings = useCardSettings();
  const [query, setQuery] = useState("");
  const [proto, setProto] = useState<"all" | "tcp" | "udp">("all");
  const ports = useMemo(() => metrics?.ports?.ports ?? [], [metrics]);

  const filtered = useMemo(() => {
    const q = query.toLowerCase();
    return ports.filter((p) => {
      if (proto !== "all" && p.protocol.toLowerCase() !== proto) return false;
      if (!q) return true;
      return (
        String(p.localPort).includes(q) ||
        (p.process ?? "").toLowerCase().includes(q) ||
        String(p.pid ?? "").includes(q) ||
        p.localAddress.toLowerCase().includes(q)
      );
    });
  }, [ports, query, proto]);

  return (
    <MetricCard
      title={t("hostMetrics.ports.title")}
      icon={<PlugIcon className="size-icon" />}
      scroll
    >
      <div className="mb-2 flex items-center gap-1">
        <PanelSearch
          value={query}
          onChange={setQuery}
          placeholder={t("hostMetrics.ports.search")}
          fill
        />
        <Select2
          value={proto}
          onChange={(e) => setProto(e.target.value as "all" | "tcp" | "udp")}
          className={`h-control w-compact-list shrink-0 px-2 text-small ${kit.content} ${kit.lineBox}`}
        >
          <option value="all">{t("hostMetrics.ports.allProtocols")}</option>
          <option value="tcp">TCP</option>
          <option value="udp">UDP</option>
        </Select2>
        <span className="shrink-0 text-small tabular-nums text-fg-dim">
          {filtered.length}
        </span>
      </div>
      <div className="flex flex-col">
        <div
          className={`grid ${settings.showDetails === false ? "grid-cols-[3.5rem_3rem_1fr]" : "grid-cols-[3.5rem_3rem_1fr_4rem]"} gap-2 pb-1 text-small font-strong text-fg-dim ${kit.lineBottom}`}
        >
          <span>{t("hostMetrics.ports.port")}</span>
          <span>{t("hostMetrics.ports.protocol")}</span>
          <span>{t("hostMetrics.ports.process")}</span>
          {settings.showDetails !== false && (
            <span className="text-right">{t("hostMetrics.ports.address")}</span>
          )}
        </div>
        {filtered.length === 0 ? (
          <span className="py-2 text-small italic text-fg-dim">
            {t("hostMetrics.ports.noData")}
          </span>
        ) : (
          filtered.map((port, i) => (
            <PortRow
              key={`${port.protocol}-${port.localPort}-${i}`}
              port={port}
            />
          ))
        )}
      </div>
    </MetricCard>
  );
}
