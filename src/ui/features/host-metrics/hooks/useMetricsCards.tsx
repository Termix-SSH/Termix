import React from "react";
import {
  useSlotContributions,
  usePluginUiPreferences,
  useTranslation,
} from "@/app-api";
import type { GridCardCatalogEntry } from "@/components/card-grid";
import {
  defaultLayoutFromWidgets,
  type HostMetricsLayout,
} from "../../../../types/host-metrics/host-metrics.js";
import type { ServerMetrics } from "../../../../types/host-metrics/metrics.js";
import type { WidgetType } from "../../../../types/host-metrics/stats-widgets.js";
import { CardSettingsContext } from "../card-settings-context.js";
import {
  CARD_DEFINITIONS,
  IMPLEMENTED_CARD_IDS,
  getCardDefinition,
  cardWorksOn,
  definitionsFromSlot,
  defaultColSpanFor,
  defaultHeightFor,
  type MetricCardHistories,
} from "../cards";
import { useHostMetricsPreferences } from "./useHostMetricsPreferences";

interface CardsOptions {
  hostId: number | null;
  enabledWidgets: WidgetType[] | undefined;
  metrics: ServerMetrics | null;
  histories: MetricCardHistories;
}

/** The layout of the tab and the cards that can go in it. */
export function useMetricsCards({
  hostId,
  enabledWidgets,
  metrics,
  histories,
}: CardsOptions) {
  const { t } = useTranslation();
  const { values: metricsPrefs } = usePluginUiPreferences<{
    columns: number;
  }>();
  const defaultLayout: HostMetricsLayout = React.useMemo(
    () => defaultLayoutFromWidgets(enabledWidgets ?? [], metricsPrefs.columns),
    [enabledWidgets, metricsPrefs.columns],
  );
  const preferences = useHostMetricsPreferences(hostId, defaultLayout);
  const { layout } = preferences;

  // Manager cards other plugins contribute (tailscale's, say), merged in next
  // to the ones this plugin ships. A contribution for a slot that never
  // arrives (its plugin is off) just never appears here.
  const managerContributions = useSlotContributions("host-metrics.managers");
  const pluginManagerDefs = React.useMemo(
    () => definitionsFromSlot(managerContributions),
    [managerContributions],
  );

  // Only render/keep cards that are implemented (metric cards in Phase A).
  const platform = metrics?.system?.platform;
  const visibleSlots = React.useMemo(
    () =>
      layout.slots.filter(
        (s) =>
          getCardDefinition(s.id, pluginManagerDefs) &&
          cardWorksOn(s.id, platform),
      ),
    [layout.slots, pluginManagerDefs, platform],
  );
  // Only what the cards show is read from the host.
  const needsKey = visibleSlots
    .map((slot) => slot.id)
    .sort()
    .join(",");
  // A stable object, so a metrics poll does not cancel a drag in progress.
  const gridLayout = React.useMemo(
    () => ({ ...layout, slots: visibleSlots }),
    [layout, visibleSlots],
  );

  const cardCatalog: GridCardCatalogEntry[] = React.useMemo(
    () => [
      ...IMPLEMENTED_CARD_IDS.filter((id) => cardWorksOn(id, platform)).map(
        (id) => ({
          id,
          label: t(CARD_DEFINITIONS[id].labelKey),
          defaultColSpan: defaultColSpanFor(id),
          defaultHeight: defaultHeightFor(id),
        }),
      ),
      ...Object.values(pluginManagerDefs).map((def) => ({
        id: def.id,
        label: t(def.labelKey),
        defaultColSpan: defaultColSpanFor(def.id),
        defaultHeight: defaultHeightFor(def.id),
      })),
    ],
    [t, pluginManagerDefs, platform],
  );

  const cardLabel = React.useCallback(
    (id: string) => {
      const def = getCardDefinition(id, pluginManagerDefs);
      return def ? t(def.labelKey) : id;
    },
    [t, pluginManagerDefs],
  );

  const renderCard = React.useCallback(
    (id: string) => {
      const def = getCardDefinition(id, pluginManagerDefs);
      if (!def) return null;
      return (
        <CardSettingsContext.Provider
          value={layout.slots.find((slot) => slot.id === id)?.settings ?? {}}
        >
          {def.render({ metrics, histories, hostId })}
        </CardSettingsContext.Provider>
      );
    },
    [metrics, histories, hostId, pluginManagerDefs, layout.slots],
  );

  return {
    preferences,
    gridLayout,
    cardCatalog,
    cardLabel,
    renderCard,
    needsKey,
  };
}
