import { useStatusColorScheme } from "@/hooks/use-status-color-scheme";
import { useMemo, useState } from "react";
import { useIsMobile } from "@/hooks/use-mobile";
import { Pane } from "@/components/pane";
import { useConfirm } from "@/components/surface/surface-hooks";
import { type TabType, type Host } from "@/types/ui-types";

import { useRegisteredDashboardCards } from "@/registry/dashboard-cards-registry";
import { useServerStatusMeta } from "@/lib/server-status";
import { useTranslation } from "react-i18next";
import {
  CardGrid,
  handleLayoutHistoryKeyDown,
  type TileSlot,
} from "@/components/card-grid";
import { homepageItemId } from "@/features/homepage/dashboard-merge";
import { DashboardActionRow } from "./DashboardActionRow";
import { DashboardTile } from "./DashboardTile";
import { PhoneCardList } from "./PhoneCardList";
import { useDashboardData } from "./dashboard-data";
import { useDashboardGrid } from "./use-dashboard-grid";
import { useCardPicker } from "./use-card-picker";

export function DashboardPage({
  onOpenSingletonTab,
  onOpenTab,
  isVisible = true,
}: {
  onOpenSingletonTab: (type: TabType, pendingEvent?: string) => void;
  onOpenTab: (host: Host, type: TabType) => void;
  /** When false, nothing on the dashboard polls. */
  isVisible?: boolean;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const isMobile = useIsMobile();
  const registeredCards = useRegisteredDashboardCards();
  const registeredIds = registeredCards.map((card) => card.id).join(",");
  const [editMode, setEditMode] = useState(false);
  const { shown, homepage, history, change, step, reset, viewRef } =
    useDashboardGrid(registeredIds, editMode);

  const data = useDashboardData(isVisible);
  const { initialLoadComplete, statusChecksOff: checksOff } =
    useServerStatusMeta();
  const statusLoading = !initialLoadComplete;
  const labels: Record<string, string> = {
    fleet: t("dashboard.cards.fleet"),
    hosts: t("dashboard.cards.hosts"),
    recent_activity: t("dashboard.recentActivity"),
    quick_actions: t("dashboard.quickActions"),
    ...Object.fromEntries(
      registeredCards.map((card) => [card.id, t(card.titleKey)]),
    ),
    service_links: t("dashboard.cards.links"),
  };

  const setConfig = (key: string, config: Record<string, unknown>) =>
    change((prev) =>
      prev.map((entry) => (entry.key === key ? { ...entry, config } : entry)),
    );

  const { pickerEntries, handleAdd } = useCardPicker({
    shown,
    labels,
    homepage,
    editMode,
    change,
  });

  const byKey = useMemo(
    () => new Map(shown.map((card) => [card.key, card])),
    [shown],
  );
  const slots: TileSlot[] = shown.map((card) => ({
    id: card.key,
    x: card.x,
    y: card.y,
    w: card.w,
    h: card.h,
    grow: card.id === "fleet",
  }));
  const applyGrid = (next: TileSlot[]) =>
    change((prev) => {
      const old = new Map(prev.map((card) => [card.key, card]));
      return next.flatMap((slot) => {
        const card = old.get(slot.id);
        return card
          ? [{ ...card, x: slot.x, y: slot.y, w: slot.w, h: slot.h ?? null }]
          : [];
      });
    });
  // Removing a Homepage widget deletes it, so it asks first.
  const onGridChange = async (next: TileSlot[]) => {
    const ids = new Set(next.map((slot) => slot.id));
    const removed = shown
      .filter((card) => !ids.has(card.key))
      .map(homepageItemId)
      .filter((id): id is number => id !== null);
    if (removed.length > 0) {
      const ok = await confirm({
        title: homepage.deleteQuestion,
        confirmLabel: t("common.delete"),
      });
      if (!ok) return;
      applyGrid(next);
      await homepage.remove(removed);
      return;
    }
    applyGrid(next);
  };

  const handleReset = async () => {
    const ok = await confirm({
      title: t("dashboardTab.resetConfirm"),
      confirmLabel: t("dashboard.reset"),
    });
    if (!ok) return;
    reset();
  };

  const startEditing = () => {
    history.clear();
    setEditMode(true);
  };

  const tileLabel = (key: string) => {
    const card = byKey.get(key);
    if (!card) return key;
    const itemId = homepageItemId(card);
    if (itemId !== null) return homepage.label(itemId);
    return card.title ?? labels[card.id] ?? card.id;
  };
  const renderTile = (key: string) => {
    const card = byKey.get(key);
    if (!card) return null;
    const itemId = homepageItemId(card);
    if (itemId !== null) return homepage.render(itemId, editMode);
    return (
      <DashboardTile
        card={card}
        title={card.title ?? labels[card.id] ?? card.id}
        data={data}
        statusLoading={statusLoading}
        checksOff={checksOff}
        isVisible={isVisible}
        editMode={editMode}
        setConfig={setConfig}
        onOpenSingletonTab={onOpenSingletonTab}
        onOpenTab={onOpenTab}
      />
    );
  };

  const statusScheme = useStatusColorScheme();

  return (
    <div
      data-layout="cards"
      data-status-colors={statusScheme}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      tabIndex={-1}
      onKeyDown={(event) =>
        handleLayoutHistoryKeyDown(event, {
          editMode,
          isVisible,
          canUndo: history.canUndo,
          canRedo: history.canRedo,
          undo: () => step("undo"),
          redo: () => step("redo"),
        })
      }
    >
      <DashboardActionRow
        editMode={editMode}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        onStep={step}
        onStart={startEditing}
        onDone={() => setEditMode(false)}
        onReset={() => void handleReset()}
      />
      <Pane edge="top" className="flex min-h-0 min-w-0 flex-1 flex-col">
        {editMode && isMobile ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            <PhoneCardList
              slots={slots}
              label={tileLabel}
              onChange={(next) => void onGridChange(next)}
              entries={pickerEntries}
              onAdd={handleAdd}
            />
          </div>
        ) : (
          <CardGrid
            slots={slots}
            editMode={editMode}
            renderCard={renderTile}
            cardLabel={tileLabel}
            onChange={(next) => void onGridChange(next)}
            pickerEntries={pickerEntries}
            onAdd={handleAdd}
            addLabel={t("dashboard.edit.addCard")}
            empty={t("dashboardTab.dropHere")}
            scrollRef={viewRef}
          />
        )}
      </Pane>
      {homepage.dialog}
    </div>
  );
}
