import { useState } from "react";
import type { PluginHostRecord } from "@/app-api";
import { shareAllows } from "@/hosts/editor/host-permissions";
import { useTunnelActions } from "./use-tunnel-actions";
import type { useClientTunnels } from "./use-client-tunnels";
import type { useSavedTunnels } from "./saved-tunnels";
import { hostTunnelsEnabled } from "./host-tunnels";
import {
  clientRows,
  serverRows,
  tunnelEnds,
  tunnelState,
  type TunnelRow,
} from "./tunnel-model";

type ClientTunnels = ReturnType<typeof useClientTunnels>;

/** Every tunnel of every host, what each is doing, and starting or stopping. */
export function useTunnelRows(
  hosts: PluginHostRecord[],
  saved: ReturnType<typeof useSavedTunnels>,
  client: ClientTunnels,
) {
  const { statuses, pending, run: runServer } = useTunnelActions();
  const [clientActions, setClientActions] = useState<
    Record<string, "start" | "stop" | "cancel">
  >({});

  const serverHosts = hosts.filter(
    (host) => host.enableSsh !== false && hostTunnelsEnabled(host),
  );
  /** The hosts a new server tunnel may be saved on. */
  const editableHosts = serverHosts.filter((host) => shareAllows(host, "edit"));
  const clientHosts = hosts.filter(
    (host) => ((host.connectionType as string | undefined) || "ssh") === "ssh",
  );
  const rows: TunnelRow[] = [
    ...serverRows(serverHosts, saved.byHost),
    ...clientRows(client.tunnels, hosts),
  ];
  const statusFor = (row: TunnelRow) =>
    row.place === "client" ? client.statuses[row.key] : statuses[row.key];
  const statusOf = (row: TunnelRow) => tunnelState(statusFor(row));
  const reasonOf = (row: TunnelRow) => statusFor(row)?.reason;
  const busyOf = (row: TunnelRow) =>
    row.place === "client"
      ? !!client.busy[row.key] || !!clientActions[row.key]
      : !!pending[row.key];
  /** What a busy row is busy with. */
  const doing = (row: TunnelRow) =>
    row.place === "client" ? clientActions[row.key] : pending[row.key];
  const endsOf = (row: TunnelRow) => tunnelEnds(row, hosts);

  const run = async (row: TunnelRow, action: "start" | "stop" | "cancel") => {
    if (row.place !== "client") return runServer(row, action);
    setClientActions((prev) => ({ ...prev, [row.key]: action }));
    try {
      await (action === "start"
        ? client.start(row.index)
        : client.stop(row.index));
    } finally {
      setClientActions((prev) => {
        const next = { ...prev };
        delete next[row.key];
        return next;
      });
    }
  };

  const toggle = (row: TunnelRow) => {
    const state = statusOf(row);
    if (state === "CONNECTED") void run(row, "stop");
    else if (state === "CONNECTING" || state === "WAITING")
      void run(row, row.place === "client" ? "stop" : "cancel");
    else void run(row, "start");
  };

  return {
    rows,
    editableHosts,
    clientHosts,
    statusOf,
    reasonOf,
    busyOf,
    doing,
    endsOf,
    toggle,
  };
}

export type TunnelRows = ReturnType<typeof useTunnelRows>;
