import { useStatusColorScheme } from "@/hooks/use-status-color-scheme";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useIsMobile } from "@/hooks/use-mobile";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { ActionRow, Pane } from "@/components/pane";
import { useConfirm } from "@/components/surface/surface-scope";
import { pluginKey } from "@/lib/plugin-i18n";
import { type TabType, type Host } from "@/types/ui-types";
import { resetRecentActivity } from "@/main-axios";

import {
  getRegisteredDashboardCard,
  useRegisteredDashboardCards,
} from "@/dashboard/dashboard-cards-registry";
import { useServerStatusMeta } from "@/lib/ServerStatusContext";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/card";
import {
  CardGrid,
  handleLayoutHistoryKeyDown,
  type CardPickerEntry,
  type TileSlot,
} from "@/components/card-grid";
import { useUndoStack } from "@/components/card-grid/undo-stack";
import { ChevronDownIcon, KebabHorizontalIcon } from "@/components/icons";
import { toast } from "sonner";
import {
  sortHostTree,
  type SortKey,
} from "@/features/classic-layout/sidebar/host-sort";
import { useStatusChecksOff } from "@/features/classic-layout/status-checks-off";
import {
  useHomepageWidgets,
  widgetSize,
} from "@/features/homepage/dashboard-widgets";
import {
  HOMEPAGE_CARD,
  homepageCardKey,
  homepageItemId,
  placeHomepageItems,
} from "@/features/homepage/dashboard-merge";
import {
  FleetCard,
  HostsCard,
  QuickActions,
  RecentActivityList,
} from "./core-cards";
import {
  AUTO_FIRST_CARDS,
  MERGED_CARDS,
  autoSlots,
  decodeGrid,
  decodeSlots,
  FLEET_HEIGHT,
  defaultGrid,
  encodeGrid,
  gridFromColumns,
  legacyDefaultGrid,
  mergeOldCards,
  sameGrid,
  type GridCard,
  type StoredSlot,
} from "./dashboard-layout";
import { PluginCardSlot } from "./PluginCardSlot";
import { PhoneCardList } from "./PhoneCardList";
import {
  placeNew,
  useDashboardData,
  useDashboardPrefs,
} from "./dashboard-data";
import { useHelpLinks } from "./help-links";

/** Cards core draws itself, in the order the Add card list shows them. */
export const CORE_CARDS = [
  "fleet",
  "hosts",
  "recent_activity",
  "quick_actions",
];

const CARD_SIZE: Record<string, { w: number; h: number }> = {
  fleet: { w: 12, h: FLEET_HEIGHT },
  hosts: { w: 4, h: 360 },
  recent_activity: { w: 4, h: 360 },
  quick_actions: { w: 4, h: 160 },
};

const HOST_SORTS: Partial<Record<SortKey, string>> = {
  default: "hosts.sortDefault",
  "name-asc": "hosts.sortNameAsc",
  "name-desc": "hosts.sortNameDesc",
  "ip-asc": "hosts.sortIpAsc",
  "ip-desc": "hosts.sortIpDesc",
  "status-online": "hosts.sortOnlineFirst",
  "status-offline": "hosts.sortOfflineFirst",
};

// The two column layout the dashboard had before the grid.
const OLD_DEFAULT_SLOTS: StoredSlot[] = [
  { key: "stats_bar_0", id: "stats_bar", panel: "main", order: 0, height: 76 },
  {
    key: "counters_bar_0",
    id: "counters_bar",
    panel: "main",
    order: 1,
    height: 52,
  },
  {
    key: "host_status_0",
    id: "host_status",
    panel: "main",
    order: 2,
    height: null,
  },
  {
    key: "quick_actions_0",
    id: "quick_actions",
    panel: "side",
    order: 0,
    height: 180,
  },
  {
    key: "recent_activity_0",
    id: "recent_activity",
    panel: "side",
    order: 1,
    height: null,
  },
];

const GRID_KEY = "dashboardTab.grid";
const OLD_KEY = "dashboardTab.slots";
const SORT_KEY = "dashboardTab.hostStatusSort";
/** Picker entry ids for cards placed from an entry: card id, then the entry key. */
const ENTRY_SEP = "::";

function readOldSlots(): StoredSlot[] | null {
  try {
    const saved = localStorage.getItem(OLD_KEY);
    if (!saved) return null;
    const parsed = JSON.parse(saved) as StoredSlot[];
    return parsed.map((s, i) => ({ ...s, key: s.key ?? `${s.id}_${i}` }));
  } catch {
    return null;
  }
}

function readCachedGrid(): GridCard[] | null {
  try {
    const saved = localStorage.getItem(GRID_KEY);
    return saved ? (JSON.parse(saved) as GridCard[]) : null;
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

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
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const confirm = useConfirm();
  const isMobile = useIsMobile();
  const registeredCards = useRegisteredDashboardCards();
  const registeredIds = registeredCards.map((card) => card.id).join(",");
  // Until the saved preferences arrive, a new browser must not save over them.
  const { layoutPrefs, prefsLoaded } = useDashboardPrefs();

  // How tall the view is, so a dashboard nobody arranged fills it.
  const [viewElement, viewRef] = useState<HTMLElement | null>(null);
  const [room, setRoom] = useState(0);
  const [fleetHeight, setFleetHeight] = useState(104);
  useLayoutEffect(() => {
    if (!viewElement) return;
    const update = () => {
      setRoom(Math.min(viewElement.clientHeight, window.innerHeight));
      setFleetHeight(viewElement.clientWidth < 720 ? FLEET_HEIGHT : 104);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(viewElement);
    return () => observer.disconnect();
  }, [viewElement]);

  const auto = useMemo(
    () => defaultGrid(registeredIds.split(","), room, false, fleetHeight),
    [registeredIds, room, fleetHeight],
  );
  // Layouts that only ever were a default, old ones too, so nobody who never
  // arranged their dashboard keeps an old default.
  const defaults = useMemo(() => {
    const ids = registeredIds.split(",");
    return [
      defaultGrid(ids),
      defaultGrid(ids, 0, false, FLEET_HEIGHT),
      defaultGrid(ids, 0, true),
      legacyDefaultGrid([]),
      legacyDefaultGrid(ids),
      gridFromColumns(OLD_DEFAULT_SLOTS),
      gridFromColumns(autoSlots(OLD_DEFAULT_SLOTS, ids)),
      gridFromColumns(autoSlots(OLD_DEFAULT_SLOTS, AUTO_FIRST_CARDS)),
    ];
  }, [registeredIds]);
  const isDefault = (grid: GridCard[]) =>
    defaults.some((entry) => sameGrid(grid, entry));

  const [cards, setCards] = useState<GridCard[]>(() => {
    const cached = readCachedGrid();
    if (cached) return mergeOldCards(cached);
    const old = readOldSlots();
    return old ? mergeOldCards(gridFromColumns(old)) : defaultGrid([]);
  });
  // Until someone moves, resizes or adds a card the dashboard is the
  // default, worked out for the current view each time, and nothing is saved.
  const [arranged, setArranged] = useState(
    () => !!readCachedGrid() || !!readOldSlots(),
  );
  const [editMode, setEditMode] = useState(false);
  const history = useUndoStack<GridCard[]>();

  // Homepage widgets share the grid. Ones the saved layout does not hold
  // yet go under the dashboard's cards, and that layout is saved once.
  const homepage = useHomepageWidgets();
  const base = arranged ? cards : auto;
  const shown = useMemo(
    () =>
      homepage.ready
        ? placeHomepageItems(base, homepage.items, homepage.layout, widgetSize)
        : base,
    [base, homepage.ready, homepage.items, homepage.layout],
  );
  const merged = shown !== base;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const change = (next: (current: GridCard[]) => GridCard[]) => {
    if (editMode) history.record(shownRef.current);
    setCards(next(shownRef.current));
    setArranged(true);
  };

  // An interface template writes the old two column format; read it now.
  useEffect(() => {
    const handler = () => {
      const old = readOldSlots();
      if (!old) return;
      setCards(mergeOldCards(gridFromColumns(old)));
      setArranged(true);
    };
    window.addEventListener("dashboardSlotsChanged", handler);
    return () => window.removeEventListener("dashboardSlotsChanged", handler);
  }, []);

  // The saved layout follows the user. Old formats move over once, merged
  // cards are swapped for the card they became, and a dashboard nobody
  // arranged stays automatic, so new cards appear on it.
  const savedGrid = layoutPrefs.values.dashboardGrid;
  const savedLines = layoutPrefs.values.dashboardSlots;
  const savedKey = JSON.stringify([savedGrid ?? null, savedLines ?? null]);
  // The saved layout the cards were last brought in line with. Until a new
  // one is taken over, the cards on screen are older than it and saving
  // them would write the old layout back, so two layouts would swap forever.
  const [syncedKey, setSyncedKey] = useState<string | null>(null);
  useEffect(() => {
    if (!prefsLoaded) return;
    setSyncedKey(savedKey);
    const grid = decodeGrid(savedGrid);
    const old = grid ? null : decodeSlots(savedLines);
    const raw = grid ?? (old ? gridFromColumns(old) : null);
    if (raw) {
      const next = mergeOldCards(raw);
      setCards((current) => (sameGrid(current, next) ? current : next));
      setArranged(!isDefault(raw));
      return;
    }
    // A layout kept only in this browser that was just a default is not
    // one anybody arranged.
    setArranged((current) => current && !isDefault(cards));
    // savedKey stands in for the saved lines, whose identity changes each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey, auto, prefsLoaded]);

  useEffect(() => {
    if (!prefsLoaded || syncedKey !== savedKey) return;
    const isAuto = !arranged && !merged;
    const lines = isAuto ? null : encodeGrid(shown);
    if (JSON.stringify(lines) !== JSON.stringify(savedGrid ?? null)) {
      layoutPrefs.set("dashboardGrid", lines);
    }
    if (lines && savedLines) layoutPrefs.set("dashboardSlots", null);
    writeLocal(GRID_KEY, isAuto ? null : JSON.stringify(shown));
    writeLocal(OLD_KEY, null);
    // layoutPrefs is a new object each render; savedKey covers what it holds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, arranged, merged, savedKey, syncedKey, prefsLoaded]);

  // The phone app still reads the Homepage's own layout.
  const syncHomepage = homepage.syncLayout;
  useEffect(() => {
    if (prefsLoaded) syncHomepage(shown);
  }, [shown, prefsLoaded, syncHomepage]);

  const data = useDashboardData(isVisible);
  const { initialLoadComplete } = useServerStatusMeta();
  const statusLoading = !initialLoadComplete;
  const checksOff = useStatusChecksOff();
  function hostSortFor(card: GridCard): SortKey {
    try {
      const sort = card.config?.sort ?? localStorage.getItem(SORT_KEY);
      if (typeof sort === "string" && Object.hasOwn(HOST_SORTS, sort))
        return sort as SortKey;
    } catch {
      // Storage may be unavailable.
    }
    return "default";
  }

  const clearActivity = async () => {
    const ok = await confirm({
      title: t("dashboardTab.clearActivityConfirm"),
      confirmLabel: t("dashboardTab.clear"),
    });
    if (!ok) return;
    try {
      await resetRecentActivity();
      data.setActivity([]);
    } catch {
      toast.error(t("dashboardTab.clearFailed"));
    }
  };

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

  const cardActions = (card: GridCard) => {
    if (editMode) return undefined;
    if (card.id === "hosts") {
      const show = card.config?.show === "pinned" ? "pinned" : "all";
      const sorts = Object.keys(HOST_SORTS) as SortKey[];
      return (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost">
              {t(
                show === "all"
                  ? "dashboard.hosts.all"
                  : "dashboard.hosts.pinned",
              )}
              <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>{t("dashboard.hosts.show")}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={show}
              onValueChange={(value) =>
                setConfig(card.key, { ...card.config, show: value })
              }
            >
              <DropdownMenuRadioItem value="pinned">
                {t("dashboard.hosts.pinned")}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="all">
                {t("dashboard.hosts.all")}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            {show === "all" && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>
                  {t("dashboard.hosts.sort")}
                </DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={hostSortFor(card)}
                  onValueChange={(value) => {
                    setConfig(card.key, { ...card.config, sort: value });
                  }}
                >
                  {sorts.map((key) => (
                    <DropdownMenuRadioItem key={key} value={key}>
                      {t(HOST_SORTS[key]!)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      );
    }
    if (card.id === "recent_activity" && data.activity.length > 0)
      return (
        <Button variant="ghost" onClick={() => void clearActivity()}>
          {t("dashboardTab.clear")}
        </Button>
      );
    return undefined;
  };

  const renderCard = (card: GridCard) => {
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
            hosts={
              card.config?.show === "pinned"
                ? data.hosts
                : (sortHostTree(
                    { name: "", children: data.hosts },
                    hostSortFor(card),
                  ).children as Host[])
            }
            activity={data.activity}
            show={card.config?.show === "pinned" ? "pinned" : "all"}
            statusLoading={statusLoading || checksOff}
            isVisible={isVisible}
            onOpenTab={onOpenTab}
          />
        );
      case "recent_activity":
        return (
          <RecentActivityList
            activity={data.activity}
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
  };

  // Entries of cards that can be placed many times, read while editing.
  const [entries, setEntries] = useState<
    Record<
      string,
      Awaited<
        ReturnType<NonNullable<(typeof registeredCards)[number]["entries"]>>
      >
    >
  >({});
  useEffect(() => {
    if (!editMode) return;
    let stop = false;
    void Promise.all(
      registeredCards
        .filter((card) => card.entries)
        .map(
          async (card) =>
            [card.id, await card.entries!(language).catch(() => [])] as const,
        ),
    ).then((list) => {
      if (!stop) setEntries(Object.fromEntries(list));
    });
    return () => {
      stop = true;
    };
    // registeredIds stands in for the list, whose identity changes each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editMode, registeredIds, language]);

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

  const pickerEntries = useMemo((): CardPickerEntry[] => {
    const placedIds = new Set(shown.map((card) => card.id));
    const fromPlugins = t("dashboardTab.fromPlugins");
    const out: CardPickerEntry[] = CORE_CARDS.map((id) => ({
      id,
      title: labels[id] ?? id,
      group: t("dashboard.title"),
      kind: "card",
      placed: placedIds.has(id),
    }));
    for (const card of registeredCards) {
      if (MERGED_CARDS[card.id]) continue;
      if (card.entries) {
        for (const entry of entries[card.id] ?? []) {
          const config = JSON.stringify(entry.config);
          out.push({
            id: `${card.id}${ENTRY_SEP}${entry.key}`,
            title: entry.title,
            description: entry.description,
            group: entry.group ?? t(card.titleKey),
            kind: entry.kind ?? "card",
            placed: shown.some(
              (placed) =>
                placed.id === card.id &&
                JSON.stringify(placed.config ?? {}) === config,
            ),
          });
        }
        continue;
      }
      out.push({
        id: card.id,
        title: labels[card.id] ?? t(card.titleKey),
        // One group per app, so the list reads as a list of apps.
        group: card.pluginId
          ? t(pluginKey(card.pluginId, "plugin.name"), {
              defaultValue: fromPlugins,
            })
          : fromPlugins,
        kind: "card",
        placed: placedIds.has(card.id),
      });
    }
    out.push(
      ...homepage.pickerEntries(
        (typeId) => `${HOMEPAGE_CARD}${ENTRY_SEP}${typeId}`,
      ),
    );
    return out;
    // labels is rebuilt each render from the same inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, entries, registeredCards, t, homepage.pickerEntries]);

  const addWidget = async (typeId: string) => {
    const added = await homepage.add(typeId).catch(() => null);
    if (!added) return;
    const key = homepageCardKey(added.itemId);
    change((prev) => [
      ...prev,
      placeNew(prev, { key, id: HOMEPAGE_CARD, w: added.w, h: added.h }),
    ]);
  };

  const handleAdd = (picked: CardPickerEntry) => {
    const [cardId, entryKey] = picked.id.split(ENTRY_SEP);
    if (cardId === HOMEPAGE_CARD) {
      void addWidget(entryKey);
      return;
    }
    const registered = getRegisteredDashboardCard(cardId);
    const entry = entryKey
      ? entries[cardId]?.find((item) => item.key === entryKey)
      : undefined;
    const size = entry?.defaultSize ??
      registered?.defaultSize ??
      CARD_SIZE[cardId] ?? {
        w: registered?.defaultPanel === "side" ? 4 : 8,
        h: registered?.defaultHeight ?? 200,
      };
    change((prev) => [
      ...prev,
      {
        ...placeNew(prev, {
          key: `${cardId}_${Date.now()}`,
          id: cardId,
          w: size.w,
          h: size.h ?? registered?.defaultHeight ?? 200,
        }),
        ...(entry ? { title: entry.title, config: entry.config } : {}),
      },
    ]);
  };

  const handleReset = async () => {
    const ok = await confirm({
      title: t("dashboardTab.resetConfirm"),
      confirmLabel: t("dashboard.reset"),
    });
    if (!ok) return;
    history.record(shownRef.current);
    setArranged(false);
    layoutPrefs.set("dashboardGrid", null);
    layoutPrefs.set("dashboardSlots", null);
    writeLocal(GRID_KEY, null);
    writeLocal(OLD_KEY, null);
    writeLocal("dashboardTab.mainWidthPct", null);
  };

  const step = (direction: "undo" | "redo") => {
    const next =
      direction === "undo"
        ? history.undo(shownRef.current)
        : history.redo(shownRef.current);
    if (!next) return;
    setCards(next);
    setArranged(true);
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
    const registered = getRegisteredDashboardCard(card.id);
    // A card that draws its own header still gets the box, never a title.
    const bare =
      !editMode &&
      !CORE_CARDS.includes(card.id) &&
      registered?.frame !== "framed";
    return (
      <Card
        className="h-full"
        flush
        title={
          bare
            ? undefined
            : (card.title ??
              // The picker beside it already says which hosts show.
              (card.id === "hosts" && !editMode
                ? t("nav.hosts")
                : (labels[card.id] ?? card.id)))
        }
        actions={bare ? undefined : cardActions(card)}
        loading={
          card.id === "recent_activity"
            ? !data.loaded.activity
            : card.id === "fleet"
              ? !data.loaded.fleet || !data.loaded.hosts
              : card.id === "hosts" && !data.loaded.hosts
        }
      >
        {renderCard(card)}
      </Card>
    );
  };

  const help = useHelpLinks();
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
      <ActionRow
        end={
          editMode ? (
            <span className="hidden truncate text-small text-fg-dim lg:inline">
              {t("dashboard.edit.hint")}
            </span>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  title={t("dashboardTab.help")}
                  aria-label={t("dashboardTab.help")}
                >
                  <KebabHorizontalIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {help.map((link) => (
                  <DropdownMenuItem key={link.label} onClick={link.open}>
                    {link.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
      >
        {editMode ? (
          <>
            <Button variant="primary" onClick={() => setEditMode(false)}>
              {t("tileGrid.done")}
            </Button>
            <Button
              disabled={!history.canUndo}
              aria-keyshortcuts="Control+Z Meta+Z"
              onClick={() => step("undo")}
            >
              {t("dashboard.edit.undo")}
            </Button>
            <Button
              disabled={!history.canRedo}
              aria-keyshortcuts="Control+Y Control+Shift+Z Meta+Shift+Z"
              onClick={() => step("redo")}
            >
              {t("dashboard.edit.redo")}
            </Button>
            <Button variant="ghost" onClick={() => void handleReset()}>
              {t("tileGrid.reset")}
            </Button>
          </>
        ) : (
          <Button onClick={startEditing}>{t("dashboard.edit.start")}</Button>
        )}
      </ActionRow>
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
