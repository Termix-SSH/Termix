import { useMemo } from "react";
import { type TabType } from "@/types/ui-types";
import {
  getRegisteredDashboardCard,
  useRegisteredDashboardCards,
} from "@/dashboard/dashboard-cards-registry";
import { PluginViewPlaceholder } from "@/plugin-host/PluginViewPlaceholder";
import { shell } from "@/plugin-host/shell-bridge";

/**
 * A plugin's card, or a placeholder that keeps the slot while its plugin is
 * off, so the card comes back in the same place when the plugin does.
 */
export function PluginCardSlot({
  id,
  isVisible,
  onOpenSingletonTab,
  config,
  setConfig,
  editMode,
}: {
  id: string;
  isVisible: boolean;
  onOpenSingletonTab: (type: TabType, pendingEvent?: string) => void;
  config?: Record<string, unknown>;
  setConfig?: (config: Record<string, unknown>) => void;
  editMode?: boolean;
}) {
  useRegisteredDashboardCards();
  const cardShell = useMemo(
    () => ({
      ...shell,
      openSingletonTab: (type: string) => onOpenSingletonTab(type as TabType),
    }),
    [onOpenSingletonTab],
  );
  const card = getRegisteredDashboardCard(id);
  if (!card) {
    return (
      <div className="flex h-full w-full overflow-hidden">
        <PluginViewPlaceholder kind="card" viewId={id} compact />
      </div>
    );
  }
  const Component = card.component;
  return (
    <Component
      isVisible={isVisible}
      shell={cardShell}
      config={config ?? {}}
      setConfig={setConfig}
      editMode={editMode}
    />
  );
}
