import { useCallback, useMemo } from "react";
import { useTranslation } from "@/app-api";
import { useSshAuthProviders } from "@/hooks/useSshAuthProviders";
import { hostOs, osLogoId } from "@/hosts/host-os";
import { useServerStatus } from "@/lib/server-status";
import {
  enabledHostProtocols,
  useHostProtocols,
} from "@/registry/host-protocols";
import type { HostGroupKey } from "@/types/host-sidebar-preferences";
import type { SmartRule } from "@/types/smart-folders";
import type { Host, HostFolder } from "@/types/ui-types";
import { hostTreeSorter, type SortKey } from "../host-sort";
import { withLiveStatus } from "../live-host-status";
import { flatHosts, smartFolderNodes } from "../smart-folders";
import { useHostUsage, useSmartFolders } from "../use-smart-folders";
import {
  hostTreeFilter,
  type FilterState,
  type HostSwitches,
} from "./host-filters";
import { groupHosts } from "./host-groups";

/** The host tree as the panel shows it: live, sorted, filtered and grouped. */
export function useShownRows({
  hostTree,
  sortKey,
  pinnedFirst,
  filters,
  groupKey,
  switches,
}: {
  hostTree: HostFolder | undefined;
  sortKey: SortKey;
  pinnedFirst: boolean;
  filters: FilterState;
  groupKey: HostGroupKey;
  switches: HostSwitches;
}) {
  const { t } = useTranslation();
  const { statuses, getStatus } = useServerStatus();
  const hostProtocols = useHostProtocols();
  const sshAuthProviders = useSshAuthProviders();
  const authOf = useCallback(
    (host: Host) => sshAuthProviders.find(host.authType)?.type ?? host.authType,
    [sshAuthProviders],
  );

  const liveTree = useMemo(
    () => (hostTree ? withLiveStatus(hostTree, getStatus) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- statuses changes when a host status changes
    [hostTree, statuses, getStatus],
  );
  // Each keeps what it has worked out, so one new status redoes one branch.
  const sort = useMemo(
    () => hostTreeSorter(sortKey, pinnedFirst),
    [sortKey, pinnedFirst],
  );
  const filter = useMemo(
    () => hostTreeFilter(filters, switches, authOf),
    [filters, switches, authOf],
  );
  // Smart folders follow the sidebar's sort and filters, not its grouping.
  const shownTree = useMemo(
    () => (liveTree ? filter(sort(liveTree)) : undefined),
    [liveTree, sort, filter],
  );

  const smartFolders = useSmartFolders();
  const smartUses = (field: SmartRule["field"]) =>
    smartFolders.some((folder) =>
      folder.rules.rules.some((rule) => rule.field === field),
    );
  const usage = useHostUsage(smartUses("lastUsed") || smartUses("os"));
  const smartNodes = useMemo(() => {
    if (!shownTree || smartFolders.length === 0) return [];
    const nodes = smartFolderNodes(
      flatHosts(shownTree.children),
      smartFolders,
      {
        authOf,
        protocolsOf: (host) => [
          ...(host.enableSsh ? ["ssh"] : []),
          ...enabledHostProtocols(host).map((protocol) => protocol.id),
        ],
        switches,
        osOf: (host) =>
          osLogoId(usage.get(String(host.id))?.os ?? hostOs(host.id)),
        lastUsedOf: (host) => {
          const at = usage.get(String(host.id))?.lastUsedAt;
          return at ? Date.parse(at) : null;
        },
        now: Date.now(),
      },
    );
    // A flat list sorts as one, not folder by folder.
    return nodes.map(sort);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a protocol plugin changes what enabledHostProtocols answers
  }, [shownTree, smartFolders, usage, hostProtocols, sort, authOf, switches]);

  const groupLabel = useCallback(
    (key: HostGroupKey, group: string): string => {
      if (group === "__none__") return t("hosts.groupUngrouped");
      if (key === "status")
        return group === "online"
          ? t("hosts.filterOnline")
          : t("hosts.filterOffline");
      if (key === "protocol") return group.toUpperCase();
      if (key === "auth") {
        const labelKey = sshAuthProviders.find(group)?.labelKey;
        return labelKey ? t(labelKey, { defaultValue: group }) : group;
      }
      return group;
    },
    [t, sshAuthProviders],
  );

  const rows = useMemo<(Host | HostFolder)[]>(
    () =>
      shownTree
        ? [
            ...smartNodes,
            ...groupHosts(shownTree, groupKey, groupLabel, authOf).children,
          ]
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a protocol plugin changes what enabledHostProtocols answers
    [shownTree, smartNodes, groupKey, groupLabel, authOf, hostProtocols],
  );

  return { rows, smartFolders };
}
