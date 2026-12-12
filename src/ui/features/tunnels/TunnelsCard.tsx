import {
  useHost,
  useHosts,
  useTranslation,
  type DashboardCardProps,
} from "@termix-ssh/plugin-sdk/frontend";
import { hostTunnelsEnabled } from "./host-tunnels";
import { TunnelList } from "./TunnelList";

/** This host's tunnels as a tile on the host page. */
export function TunnelsHostTile({
  hostId,
  isVisible = true,
}: {
  hostId: number;
  isVisible?: boolean;
}) {
  const { t } = useTranslation();
  const host = useHost(hostId);
  return (
    <TunnelList
      hosts={host ? [host] : []}
      showHost={false}
      isVisible={isVisible}
      empty={
        <p className="p-3 text-xs text-muted-foreground">
          {t("hostTile.empty")}
        </p>
      }
    />
  );
}

/** Dashboard card: every tunnel the user can reach, with start and stop. */
export function TunnelsCard({ isVisible, shell }: DashboardCardProps) {
  const { t } = useTranslation();
  const { hosts } = useHosts();
  return (
    <TunnelList
      hosts={hosts.filter(
        (host) => host.enableSsh !== false && hostTunnelsEnabled(host),
      )}
      showHost
      isVisible={isVisible}
      empty={
        <button
          type="button"
          onClick={() => shell.openSingletonTab("tunnel")}
          className="p-3 text-left text-xs text-muted-foreground hover:text-foreground"
        >
          {t("tunnels.noSshTunnels")}
        </button>
      }
    />
  );
}
