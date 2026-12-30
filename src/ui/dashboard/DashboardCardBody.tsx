import type { Host, TabType } from "@/types/ui-types";
import {
  FleetCard,
  HostsCard,
  QuickActions,
  RecentActivityList,
} from "./core-cards";
import type { useDashboardData } from "./dashboard-data";
import type { GridCard } from "./dashboard-layout";
import { hostShowFor, hostSortFor } from "./hosts-card-config";
import { PluginCardSlot } from "./PluginCardSlot";

/** What is inside one card of the dashboard. */
export function DashboardCardBody({
  card,
  data,
  statusLoading,
  checksOff,
  isVisible,
  editMode,
  setConfig,
  onOpenSingletonTab,
  onOpenTab,
}: {
  card: GridCard;
  data: ReturnType<typeof useDashboardData>;
  statusLoading: boolean;
  checksOff: boolean;
  isVisible: boolean;
  editMode: boolean;
  setConfig: (key: string, config: Record<string, unknown>) => void;
  onOpenSingletonTab: (type: TabType, pendingEvent?: string) => void;
  onOpenTab: (host: Host, type: TabType) => void;
}) {
  switch (card.id) {
    case "fleet":
      return (
        <FleetCard
          hosts={data.hosts}
          credentialCount={data.credentialCount}
          server={data.server}
          statusLoading={statusLoading}
          onOpenSingletonTab={onOpenSingletonTab}
        />
      );
    case "hosts":
      return (
        <HostsCard
          hosts={data.hosts}
          activity={data.activity}
          show={hostShowFor(card)}
          sort={hostSortFor(card)}
          statusLoading={statusLoading || checksOff}
          isVisible={isVisible}
          onOpenTab={onOpenTab}
        />
      );
    case "recent_activity":
      return (
        <RecentActivityList
          activity={data.activity}
          failed={data.activityFailed}
          hosts={data.hosts}
          onOpenTab={onOpenTab}
        />
      );
    case "quick_actions":
      return (
        <QuickActions
          onOpenSingletonTab={onOpenSingletonTab}
          isAdmin={data.isAdmin}
        />
      );
    default:
      return (
        <PluginCardSlot
          id={card.id}
          isVisible={isVisible}
          onOpenSingletonTab={onOpenSingletonTab}
          config={card.config}
          setConfig={(config) => setConfig(card.key, config)}
          editMode={editMode}
        />
      );
  }
}
