import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  useHomepageWidgets,
  widgetSize,
} from "@/features/homepage/dashboard-widgets";
import { placeHomepageItems } from "@/features/homepage/dashboard-merge";
import { useUndoStack } from "@/components/card-grid/undo-stack";
import {
  AUTO_FIRST_CARDS,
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
import { useDashboardPrefs } from "./dashboard-data";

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

/** How tall and wide the view is. */
function useViewRoom() {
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

  return { viewRef, room, fleetHeight };
}

/**
 * The cards on the dashboard and where they sit: the default for this view,
 * or the arranged layout that follows the user, with the Homepage widgets.
 */
export function useDashboardGrid(registeredIds: string, editMode: boolean) {
  // Until the saved preferences arrive, a new browser must not save over them.
  const { layoutPrefs, prefsLoaded } = useDashboardPrefs();
  const { viewRef, room, fleetHeight } = useViewRoom();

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
  const history = useUndoStack<GridCard[]>();

  // Homepage widgets share the grid. Ones the saved layout does not hold
  // yet go under the dashboard's cards, and that layout is saved once.
  const homepage = useHomepageWidgets(editMode);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- savedKey stands in for the saved lines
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- layoutPrefs is new each render, savedKey covers it
  }, [shown, arranged, merged, savedKey, syncedKey, prefsLoaded]);

  // The phone app still reads the Homepage's own layout.
  const syncHomepage = homepage.syncLayout;
  useEffect(() => {
    if (prefsLoaded) syncHomepage(shown);
  }, [shown, prefsLoaded, syncHomepage]);

  const reset = () => {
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

  return { shown, homepage, history, change, step, reset, viewRef };
}
