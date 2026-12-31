import { useTranslation, type PluginHostRecord } from "@/app-api";
import { ToolbarSelect } from "@/components/panel-layout";
import type { TunnelRow } from "./tunnel-model";
import { ALL, type Filters, type StateFilter } from "./tunnel-filters";

/** Which tunnels the table shows. */
export function TunnelFilters({
  filters,
  onState,
  onHost,
  hosts,
  rows,
}: {
  filters: Filters;
  onState: (state: StateFilter) => void;
  onHost: (host: string) => void;
  hosts: PluginHostRecord[];
  rows: TunnelRow[];
}) {
  const { t } = useTranslation();
  const withTunnels = hosts.filter(
    (host) =>
      String(host.id) === filters.host ||
      rows.some((row) => String(row.hostId) === String(host.id)),
  );
  return (
    <>
      <ToolbarSelect<StateFilter>
        label={t("screen.colState")}
        value={filters.state}
        onChange={onState}
        options={[
          { value: ALL, label: t("screen.stateAll") },
          { value: "running", label: t("screen.stateRunning") },
          { value: "stopped", label: t("screen.stateStopped") },
        ]}
      />
      <ToolbarSelect
        label={t("screen.allHosts")}
        value={filters.host}
        onChange={onHost}
        options={[
          { value: ALL, label: t("screen.allHosts") },
          ...withTunnels.map((host) => ({
            value: String(host.id),
            label: host.name || host.ip,
          })),
        ]}
      />
    </>
  );
}
