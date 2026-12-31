import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { LayoutEditButtons } from "@/components/card-grid/LayoutEditButtons";
import { SyncIcon } from "@/components/icons";
import { ActionRow } from "@/components/pane";
import { ComponentSlot } from "@/shell/ActionSlot";
import { defaultLayoutFromWidgets } from "../../../types/host-metrics/host-metrics.js";
import type { WidgetType } from "../../../types/host-metrics/stats-widgets.js";
import { HistoryRangeTabs } from "./cards/history-range";
import { useHistoryRange } from "./cards/use-history-range";
import type { MetricsHostConfig } from "./host-config";
import type { useHostMetricsPreferences } from "./hooks/useHostMetricsPreferences";
import { UpkeepMenu } from "./upkeep/UpkeepMenu";

interface MetricsToolbarProps {
  host: MetricsHostConfig | undefined;
  preferences: ReturnType<typeof useHostMetricsPreferences>;
  enabledWidgets: WidgetType[] | undefined;
  showRange: boolean;
  isRefreshing: boolean;
  onRefresh: () => void;
  onOpenTemplates: () => void;
  onOpenTransfer: () => void;
}

export function MetricsToolbar(props: MetricsToolbarProps) {
  const { t } = useTranslation();
  if (!props.preferences.isEditing) return <ViewToolbar {...props} />;
  const { preferences } = props;
  return (
    <ActionRow
      end={
        <span className="hidden truncate text-small text-fg-dim lg:inline">
          {t("hostMetrics.editModeInstructions")}
        </span>
      }
    >
      <LayoutEditButtons
        onDone={preferences.finishEditing}
        canUndo={preferences.canUndo}
        canRedo={preferences.canRedo}
        onStep={(way) =>
          way === "undo" ? preferences.undo() : preferences.redo()
        }
      />
      <Button variant="ghost" onClick={props.onOpenTemplates}>
        {t("hostMetrics.layoutTemplates.open")}
      </Button>
      <Button variant="ghost" onClick={props.onOpenTransfer}>
        {t("hostMetrics.transfer.open")}
      </Button>
      <Button variant="ghost" onClick={preferences.discardChanges}>
        {t("hostMetrics.discardChanges")}
      </Button>
      <Button
        variant="ghost"
        onClick={() =>
          preferences.setLayout(
            defaultLayoutFromWidgets(props.enabledWidgets ?? []),
          )
        }
      >
        {t("tileGrid.reset")}
      </Button>
    </ActionRow>
  );
}

function ViewToolbar({
  host,
  preferences,
  showRange,
  isRefreshing,
  onRefresh,
}: MetricsToolbarProps) {
  const { t } = useTranslation();
  const history = useHistoryRange();
  const refresh = () => {
    onRefresh();
    if (history.range !== "live") history.reload();
  };
  return (
    <ActionRow
      end={
        <>
          <ComponentSlot
            slotId="host-metrics.toolbar"
            props={{ hostId: host?.id, host }}
          />
          <Button
            variant="ghost"
            size="icon"
            onClick={refresh}
            busy={isRefreshing}
            title={t("hostMetrics.refresh")}
            aria-label={t("hostMetrics.refresh")}
          >
            <SyncIcon />
          </Button>
          <UpkeepMenu host={host} />
        </>
      }
    >
      <Button onClick={preferences.beginEditing}>
        {t("hostMetrics.customize")}
      </Button>
      {showRange && <HistoryRangeTabs />}
    </ActionRow>
  );
}
