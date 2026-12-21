import { useCardSettings } from "../card-settings";
import { Card } from "@/components/card";
import { SearchBox } from "@/components/search-box";
import { Select } from "@/components/select";
import { Table, type TableColumn } from "@/components/table";
import {
  type ServerMetrics,
  type ListeningPort,
} from "../../../../types/host-metrics/metrics.js";
import { useMemo, useState } from "react";
import { PlugIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";

type Protocol = "all" | "tcp" | "udp";

function formatAddress(addr: string) {
  return addr === "0.0.0.0" || addr === "*" || addr === "::" ? "*" : addr;
}

const processOf = (port: ListeningPort) =>
  port.process ?? (port.pid ? `PID ${port.pid}` : "-");

export function filterPorts(
  ports: ListeningPort[],
  query: string,
  proto: Protocol,
): ListeningPort[] {
  const q = query.trim().toLowerCase();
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
}

export function PortsCard({ metrics }: { metrics: ServerMetrics | null }) {
  const { t } = useTranslation();
  const settings = useCardSettings();
  const [query, setQuery] = useState("");
  const [proto, setProto] = useState<Protocol>("all");
  const ports = useMemo(() => metrics?.ports?.ports ?? [], [metrics]);
  const filtered = useMemo(
    () => filterPorts(ports, query, proto),
    [ports, query, proto],
  );
  // ss can list the same socket twice, so each row gets its own key.
  const keys = useMemo(() => {
    const seen = new Map<string, number>();
    return new Map(
      filtered.map((port) => {
        const base = `${port.protocol}-${port.localAddress}-${port.localPort}-${port.pid ?? ""}`;
        const count = seen.get(base) ?? 0;
        seen.set(base, count + 1);
        return [port, count ? `${base}#${count}` : base] as const;
      }),
    );
  }, [filtered]);

  const columns: TableColumn<ListeningPort>[] = [
    {
      id: "port",
      header: t("hostMetrics.ports.port"),
      cell: (port) => port.localPort,
      sortValue: (port) => Number(port.localPort),
      width: 72,
      align: "end",
      mono: true,
    },
    {
      id: "protocol",
      header: t("hostMetrics.ports.protocol"),
      cell: (port) => port.protocol.toUpperCase(),
      sortValue: (port) => port.protocol,
      width: 88,
      dim: true,
    },
    {
      id: "process",
      header: t("hostMetrics.ports.process"),
      cell: processOf,
      sortValue: processOf,
      width: 140,
    },
    ...(settings.showDetails !== false
      ? [
          {
            id: "address",
            header: t("hostMetrics.ports.address"),
            cell: (port: ListeningPort) => formatAddress(port.localAddress),
            sortValue: (port: ListeningPort) => port.localAddress,
            minWidth: 96,
            mono: true,
            dim: true,
          },
        ]
      : []),
  ];

  return (
    <Card
      title={t("hostMetrics.ports.title")}
      icon={<PlugIcon className="size-icon" />}
      actions={
        <>
          <span className="text-small text-fg-dim tabular-nums">
            {filtered.length}
          </span>
          <Select
            aria-label={t("hostMetrics.ports.filter")}
            value={proto}
            onValueChange={(value) => setProto(value as Protocol)}
            options={[
              { value: "all", label: t("hostMetrics.ports.allProtocols") },
              { value: "tcp", label: "TCP" },
              { value: "udp", label: "UDP" },
            ]}
            className="w-short-field shrink-0"
          />
        </>
      }
      toolbar={
        <SearchBox
          value={query}
          onChange={setQuery}
          placeholder={t("hostMetrics.ports.search")}
          className="min-w-0 flex-1"
        />
      }
      flush
      scroll={false}
      maxBodyHeight={420}
    >
      <Table
        label={t("hostMetrics.ports.title")}
        columns={columns}
        rows={filtered}
        rowKey={(port) => keys.get(port) ?? ""}
        state={
          <div className="p-6 text-center text-normal text-fg-dim">
            {ports.length === 0
              ? t("hostMetrics.ports.noData")
              : t("hostMetrics.ports.noMatch")}
          </div>
        }
      />
    </Card>
  );
}
