import { useEffect, useState } from "react";
import {
  useHosts,
  useToast,
  useTranslation,
  type PluginHostRecord,
} from "@/app-api";
import { IconButton } from "@/components/button";
import { PlayIcon, SquareIcon } from "@/components/icons";
import { ListRow } from "@/components/list";
import { BarMenuEntry } from "@/components/bar-menu";
import { LoadingState } from "@/components/loading-state";
import { StatusDot } from "@/components/status";
import {
  connectTunnel,
  disconnectTunnel,
  subscribeTunnelStatuses,
  type TunnelStatusMap,
} from "./api";
import { connectRequestFor } from "./host-tunnels";
import { useSavedTunnels } from "./saved-tunnels";
import {
  isActive,
  serverRows,
  STATE_TEXT_KEYS,
  STATE_TONES,
  tunnelEnds,
  tunnelState,
  tunnelTitle,
  type TunnelRow,
} from "./tunnel-model";

/** A short list of server tunnels with live state and start or stop. */
export function TunnelList({
  hosts,
  showHost,
  isVisible,
  empty,
  menu = false,
}: {
  hosts: PluginHostRecord[];
  showHost: boolean;
  isVisible: boolean;
  empty: React.ReactNode;
  /** Rows in the menu look, for the bottom bar. */
  menu?: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const { hosts: allHosts } = useHosts();
  const saved = useSavedTunnels();
  const [statuses, setStatuses] = useState<TunnelStatusMap>({});
  const [acting, setActing] = useState("");

  useEffect(() => {
    if (!isVisible) return;
    return subscribeTunnelStatuses(setStatuses);
  }, [isVisible]);

  const rows = serverRows(hosts, saved.byHost);

  const toggle = async (row: TunnelRow, running: boolean) => {
    if (!row.host) return;
    setActing(row.key);
    try {
      if (running) await disconnectTunnel(row.key);
      else
        await connectTunnel(connectRequestFor(row.host, row.index, row.tunnel));
    } catch {
      toast.error(t("tunnels.manualControlError"));
    } finally {
      setActing("");
    }
  };

  if (!saved.loaded) return <LoadingState label={t("common.loading")} />;
  if (rows.length === 0) return <>{empty}</>;

  return (
    <div role="group" aria-label={t("nav.tunnels")} className="flex flex-col">
      {rows.map((row) => {
        const state = tunnelState(statuses[row.key]);
        const running = isActive(state);
        const ends = tunnelEnds(row, allHosts);
        const label = running ? t("tunnels.stop") : t("tunnels.start");
        const icon = (
          <StatusDot
            tone={STATE_TONES[state]}
            title={t(STATE_TEXT_KEYS[state])}
          />
        );
        const detail = showHost ? row.host?.name : t(STATE_TEXT_KEYS[state]);
        const button = (
          <IconButton
            label={label}
            disabled={acting === row.key}
            busy={acting === row.key}
            onClick={(event) => {
              event.stopPropagation();
              void toggle(row, running);
            }}
          >
            {running ? <SquareIcon /> : <PlayIcon />}
          </IconButton>
        );
        const title = tunnelTitle(row.tunnel, ends);
        if (menu)
          return (
            <BarMenuEntry
              key={row.key}
              icon={icon}
              title={title}
              detail={detail}
              actions={button}
            />
          );
        return (
          <ListRow
            key={row.key}
            icon={icon}
            title={title}
            detail={detail}
            end={button}
          />
        );
      })}
    </div>
  );
}
