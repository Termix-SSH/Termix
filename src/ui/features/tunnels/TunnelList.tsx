import { useHosts, useTranslation, type PluginHostRecord } from "@/app-api";
import { IconButton } from "@/components/button";
import { PlayIcon, SquareIcon } from "@/components/icons";
import { ListRow } from "@/components/list";
import { BarMenuEntry } from "@/components/bar-menu";
import { LoadingState } from "@/components/loading-state";
import { StatusDot } from "@/components/status";
import { useTunnelActions } from "./use-tunnel-actions";
import { useSavedTunnels } from "./saved-tunnels";
import {
  canChangeTunnel,
  isActive,
  serverRows,
  STATE_TEXT_KEYS,
  STATE_TONES,
  tunnelEnds,
  tunnelState,
  tunnelTitle,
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
  const { hosts: allHosts } = useHosts();
  const saved = useSavedTunnels();
  const { statuses, pending, run } = useTunnelActions(isVisible);
  const rows = serverRows(hosts, saved.byHost);

  if (!saved.loaded) return <LoadingState label={t("common.loading")} />;
  if (rows.length === 0) return <>{empty}</>;

  return (
    <div role="group" aria-label={t("nav.tunnels")} className="flex flex-col">
      {rows.map((row) => {
        const state = tunnelState(statuses[row.key]);
        const running = isActive(state);
        const ends = tunnelEnds(row, allHosts);
        const label = running ? t("tunnels.stop") : t("tunnels.start");
        const action = pending[row.key];
        const stateLabel = t(
          action
            ? action === "start"
              ? "tunnels.starting"
              : "tunnels.stopping"
            : STATE_TEXT_KEYS[state],
        );
        const icon = (
          <StatusDot
            tone={action ? "info" : STATE_TONES[state]}
            title={stateLabel}
          />
        );
        const detail = showHost && !action ? row.host?.name : stateLabel;
        const button = canChangeTunnel(row) && (
          <IconButton
            label={label}
            disabled={!!action}
            busy={!!action}
            onClick={(event) => {
              event.stopPropagation();
              void run(row, running ? "stop" : "start");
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
