import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TabProps } from "@/app-api";
import { ActionRow, Pane } from "@/components/pane";
import {
  CardGrid,
  appendTile,
  handleLayoutHistoryKeyDown,
  type CardPickerEntry,
  type TileSlot,
} from "@/components/card-grid";
import { LayoutEditButtons } from "@/components/card-grid/LayoutEditButtons";
import { useUndoStack } from "@/components/card-grid/undo-stack";
import { Card } from "@/components/card";
import { Button } from "@/components/button";
import { Switch } from "@/components/switch";
import { PeopleIcon } from "@/components/icons";
import { useConfirm } from "@/components/surface/surface-hooks";
import { PhoneCardList } from "@/dashboard/PhoneCardList";
import { useIsMobile } from "@/hooks/use-mobile";
import { useActionSlot } from "@/hooks/use-action-slot";
import { useShell } from "@/shell/controller/shell-context";
import { useHostKeyChanged, useHostStatus } from "@/lib/server-status";
import { useHostActions, hostActionsFor } from "@/registry/host-contributions";
import { useHostSections } from "@/registry/host-sections";
import { canEditHost } from "@/hosts/editor/host-permissions";
import { HostShareModal } from "@/hosts/HostShareModal";
import type { Host } from "@/types/ui-types";
import {
  ActivityCard,
  ContainersCard,
  DetailsCard,
  NotesCard,
  OpenConnectionsCard,
  StatusCard,
  ToolsCard,
} from "./overview/OverviewCards";
import {
  useOverviewData,
  useOverviewSample,
} from "./overview/use-overview-data";
import { requestSources } from "./page-requests";
import { useOverviewLayout } from "./overview/use-overview-layout";
import { overviewCardSize, tileCardId } from "./overview/overview-layout";

interface OverviewCard {
  label: string;
  /** Group in the add list. */
  group: string;
  kind: CardPickerEntry["kind"];
  node: ReactNode;
}

function HostCards({ host, isVisible }: { host: Host; isVisible: boolean }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const isMobile = useIsMobile();
  const hosts = useShell((shell) => shell.hosts);
  const callbacks = useShell((shell) => shell.callbacks);
  const tabs = useShell((shell) => ({
    list: shell.tabs.list,
    open: shell.tabs.open,
    openSingleton: shell.tabs.openSingleton,
    handleFor: shell.tabs.handleFor,
  }));
  const id = Number(host.id);
  const sample = useOverviewSample(id, isVisible);
  const keyChanged = useHostKeyChanged(id);
  const status = useHostStatus(id, host.statusCheckEnabled);
  const actions = hostActionsFor(useHostActions(), host);
  const [share, setShare] = useState(false);
  const data = useOverviewData(host, share);
  const tiles = useActionSlot("host-page.tiles", { host, hostId: id }).filter(
    (item) =>
      item.kind === "component" && item.component && item.pluginId !== "docker",
  );
  const sections = useHostSections().filter((section) => section.when(host));

  const [editMode, setEditMode] = useState(false);
  const overviewGroup = t("frame.overview");
  const cards = new Map<string, OverviewCard>();
  const core = (cardId: string, label: string, node: ReactNode) =>
    cards.set(cardId, { label, group: overviewGroup, kind: "card", node });
  core(
    "status",
    t("hostsPage.statusLabel"),
    <StatusCard
      host={host}
      sample={sample}
      status={status}
      keyChanged={keyChanged}
    />,
  );
  core(
    "details",
    t("hosts.connectionDetails"),
    <DetailsCard
      host={host}
      credential={data.credential}
      access={data.access}
      jumpNames={
        host.jumpHosts
          ?.map(
            (j) =>
              hosts.list.find((h) => String(h.id) === String(j.hostId))?.name ||
              t("hostsPage.hiddenJump"),
          )
          .join(", ") ?? ""
      }
      source={data.source}
      onSource={(sourceId) => {
        requestSources({ view: "edit", sourceId });
        tabs.openSingleton("hosts");
      }}
      onEdit={
        !editMode && canEditHost(host) && callbacks.editHost
          ? () => callbacks.editHost?.(id)
          : undefined
      }
    />,
  );
  core(
    "tools",
    t("hostsPage.tools"),
    <ToolsCard host={host} actions={actions} shell={callbacks} />,
  );
  core(
    "activity",
    t("hostsPage.activity"),
    <ActivityCard events={data.recent} />,
  );
  core(
    "notes",
    t("hostsPage.notes"),
    <NotesCard host={host} reload={hosts.reload} editing={editMode} />,
  );
  if (actions.some((a) => a.tabType === "docker"))
    core(
      "containers",
      t("hostsPage.containers"),
      <ContainersCard
        hostId={id}
        open={() => tabs.open(host, "docker")}
        editing={editMode}
      />,
    );
  if (actions.some((a) => a.tabType === "terminal"))
    core(
      "connection",
      t("hostsPage.openConnections"),
      <OpenConnectionsCard
        hostId={id}
        handles={tabs.list
          .filter((tab) => tab.type === "terminal" && tab.host?.id === host.id)
          .map((tab) => tabs.handleFor(tab.id) ?? null)}
        isVisible={isVisible}
      />,
    );
  for (const tile of tiles) {
    const title = t(tile.titleKey);
    cards.set(tileCardId(tile.actionId), {
      label: title,
      group: t("hostsPage.liveGroup"),
      kind: tile.pluginId === "host-metrics" ? "chart" : "card",
      node: (
        <Card className="h-full" flush title={title}>
          {tile.component && (
            <tile.component hostId={id} host={host} isVisible={isVisible} />
          )}
        </Card>
      ),
    });
  }

  for (const { id: sectionId, titleKey, component: Section } of sections) {
    const title = t(titleKey);
    cards.set(tileCardId(`section.${sectionId}`), {
      label: title,
      group: t("hostsPage.liveGroup"),
      kind: "card",
      node: (
        <Card className="h-full" flush title={title}>
          <Section host={host} isVisible={isVisible} shell={callbacks} />
        </Card>
      ),
    });
  }

  const available = [...cards.keys()];
  const layout = useOverviewLayout(host.id, available);
  const history = useUndoStack<TileSlot[]>();
  const slotsRef = useRef(layout.slots);
  slotsRef.current = layout.slots;

  const change = (next: TileSlot[]) => {
    history.record(slotsRef.current);
    layout.save(next);
  };
  const step = (direction: "undo" | "redo") => {
    const next =
      direction === "undo"
        ? history.undo(slotsRef.current)
        : history.redo(slotsRef.current);
    if (next) layout.save(next);
  };
  const add = (entry: CardPickerEntry) => {
    const size = overviewCardSize(entry.id);
    change(appendTile(slotsRef.current, { id: entry.id, ...size }));
  };
  const reset = async () => {
    const ok = await confirm({
      title: t(
        layout.own
          ? "hostsPage.overviewResetOwn"
          : "hostsPage.overviewResetShared",
      ),
      confirmLabel: t("tileGrid.reset"),
    });
    if (!ok) return;
    history.record(slotsRef.current);
    layout.reset();
  };
  const setOwn = async (on: boolean) => {
    if (!on) {
      const ok = await confirm({
        title: t("hostsPage.overviewUseShared"),
        description: t("hostsPage.overviewUseSharedHint"),
        confirmLabel: t("hostsPage.overviewUseSharedConfirm"),
      });
      if (!ok) return;
    }
    history.clear();
    layout.setOwn(on);
  };

  const pickerEntries: CardPickerEntry[] = available.map((cardId) => {
    const card = cards.get(cardId)!;
    return {
      id: cardId,
      title: card.label,
      group: card.group,
      kind: card.kind,
      placed: layout.slots.some((slot) => slot.id === cardId),
    };
  });
  const label = (cardId: string) => cards.get(cardId)?.label ?? cardId;

  return (
    <div
      data-layout="cards"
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
      <ActionRow
        end={
          editMode ? (
            <span className="hidden truncate text-small text-fg-dim lg:inline">
              {t("dashboard.edit.hint")}
            </span>
          ) : (
            data.mayShare && (
              <Button onClick={() => setShare(true)}>
                <PeopleIcon />
                {t("hosts.shareHost")}
              </Button>
            )
          )
        }
      >
        {editMode ? (
          <>
            <LayoutEditButtons
              onDone={() => setEditMode(false)}
              canUndo={history.canUndo}
              canRedo={history.canRedo}
              onStep={step}
            />
            <Button variant="ghost" onClick={() => void reset()}>
              {t("tileGrid.reset")}
            </Button>
            <label className="flex items-center gap-2 ps-2">
              <Switch
                checked={layout.own}
                onCheckedChange={(on) => void setOwn(on)}
                aria-label={t("hostsPage.onlyThisHost")}
              />
              <span className="whitespace-nowrap">
                {t("hostsPage.onlyThisHost")}
              </span>
            </label>
          </>
        ) : (
          <Button
            onClick={() => {
              history.clear();
              setEditMode(true);
            }}
          >
            {t("dashboard.edit.start")}
          </Button>
        )}
      </ActionRow>
      <Pane edge="top" className="flex min-h-0 min-w-0 flex-1 flex-col">
        {editMode && isMobile ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            <PhoneCardList
              slots={layout.slots}
              label={label}
              onChange={change}
              entries={pickerEntries}
              onAdd={add}
            />
          </div>
        ) : (
          <CardGrid
            slots={layout.slots}
            editMode={editMode}
            renderCard={(cardId) => cards.get(cardId)?.node ?? null}
            cardLabel={label}
            onChange={change}
            pickerEntries={pickerEntries}
            onAdd={add}
            addLabel={t("dashboard.edit.addCard")}
            empty={t("hostsPage.overviewEmpty")}
          />
        )}
      </Pane>
      {share && (
        <HostShareModal host={host} open onClose={() => setShare(false)} />
      )}
    </div>
  );
}

export function HostOverview({ host: tabHost, isVisible }: TabProps) {
  const hosts = useShell((shell) => shell.hosts);
  const host = hosts.list.find((h) => h.id === String(tabHost?.id));
  return host ? (
    <HostCards key={host.id} host={host} isVisible={isVisible ?? true} />
  ) : null;
}
