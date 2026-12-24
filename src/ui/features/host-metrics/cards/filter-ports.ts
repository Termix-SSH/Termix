import type { ListeningPort } from "@/types/host-metrics/metrics";
import type { Protocol } from "@/features/host-metrics/cards/PortsCard";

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
