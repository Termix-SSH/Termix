import { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { openBugReport } from "../report-bug";
import { APP_VERSION } from "@/lib/app-version";
import { useIsMobile } from "@/hooks/use-mobile";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { pluginKey } from "@/lib/plugin-i18n";
import { Kbd } from "@/components/kbd";
import { PanelShell } from "@/components/panel-layout";
import { useConfirm } from "@/components/surface/surface-scope";
import { DASHBOARD_CARDS } from "@/lib/theme";
import {
  type DashboardCardId,
  type TabType,
  type Host,
} from "@/types/ui-types";
import {
  getSSHHosts,
  releaseUrlFrom,
  resetRecentActivity,
  getUserInfo,
} from "@/main-axios";
import {
  getUptime,
  getRecentActivity,
  type RecentActivityItem,
} from "@/api/dashboard-api";
import { getVersionInfo, getDatabaseHealth } from "@/api/system-status-api";
import { getCredentials } from "@/api/credentials-api";
import { isElectron } from "@/lib/electron";
import {
  getRegisteredDashboardCard,
  useRegisteredDashboardCards,
} from "@/dashboard/dashboard-cards-registry";
import { PluginViewPlaceholder } from "@/plugin-host/PluginViewPlaceholder";
import { shell } from "@/plugin-host/shell-bridge";
import {
  useServerStatus,
  useServerStatusMeta,
} from "@/lib/ServerStatusContext";
import { sshHostToHost } from "@/sidebar/HostManagerData";
import { Select2 } from "@/components/select2";
import { reportCoreIssueUrl } from "@/lib/issue-url";
import { docsUrl } from "@/lib/docs";
import { useUiPreferencesContext } from "@/contexts/UiPreferencesContext";
import {
  TileFrame,
  TileEditBar,
  appendTile,
  type TilePickerEntry,
  type TileSlot,
} from "@/components/tile-grid";
import { usePluginUiPreferences, useTranslation } from "@/app-api";
import {
  AUTO_FIRST_CARDS,
  autoSlots,
  decodeGrid,
  defaultGrid,
  decodeSlots,
  encodeGrid,
  gridFromColumns,
  sameGrid,
  type GridCard,
} from "./dashboard-layout";
import {
  Activity,
  Check,
  CircleHelp,
  Database,
  LayoutGrid,
  Pencil,
  Server,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { withLiveHostStatus } from "../sidebar/live-host-status";
import { sortHostTree, type SortKey } from "../sidebar/host-sort";
import { useStatusChecksOff } from "../status-checks-off";
import {
  CountersStrip,
  HostStatusList,
  QuickActions,
  RecentActivityList,
  StatsStrip,
  type VersionStatus,
} from "./dashboard-core-cards";
import { pluginIcon } from "../plugin-icon";
import { CardGrid } from "@/components/card-grid";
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

export { HostStatusList as HostStatusCard } from "./dashboard-core-cards";

const HOST_STATUS_SORT_LABELS: Partial<Record<SortKey, string>> = {
  default: "hosts.sortDefault",
  "name-asc": "hosts.sortNameAsc",
  "name-desc": "hosts.sortNameDesc",
  "ip-asc": "hosts.sortIpAsc",
  "ip-desc": "hosts.sortIpDesc",
  "status-online": "hosts.sortOnlineFirst",
  "status-offline": "hosts.sortOfflineFirst",
};
const HOST_STATUS_SORTS = Object.keys(HOST_STATUS_SORT_LABELS) as SortKey[];

// ─── Types ────────────────────────────────────────────────────────────────────

type PanelId = "main" | "side";

type CardSlot = {
  key: string;
  id: DashboardCardId;
  panel: PanelId;
  order: number;
  height: number | null;
};

// ─── Default layout ───────────────────────────────────────────────────────────

const DEFAULT_SLOTS: CardSlot[] = [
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

/** Cards core draws itself, how they are framed and what marks them. */
const CORE_CARD_META: Record<
  string,
  { icon: React.ElementType; frame: "framed" | "bare" }
> = {
  stats_bar: { icon: Activity, frame: "bare" },
  counters_bar: { icon: Database, frame: "bare" },
  quick_actions: { icon: Zap, frame: "framed" },
  host_status: { icon: Server, frame: "framed" },
  recent_activity: { icon: Activity, frame: "framed" },
};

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

function isStatusCheckEnabled(host: Host): boolean {
  return host.statusCheckEnabled !== false;
}

interface CardMeta {
  label: string;
  icon: React.ElementType;
  frame: "framed" | "bare";
  action?: React.ReactNode;
}

const GRID_KEY = "dashboardTab.grid";
const OLD_KEY = "dashboardTab.slots";

function readOldSlots(): CardSlot[] | null {
  try {
    const saved = localStorage.getItem(OLD_KEY);
    if (!saved) return null;
    const parsed = JSON.parse(saved) as CardSlot[];
    return parsed.map((s, i) => ({ key: s.key ?? `${s.id}_${i}`, ...s }));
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

/** Picker entry ids for cards placed from an entry: card id, then the entry key. */
const ENTRY_SEP = "::";

// ─── DashboardTab ─────────────────────────────────────────────────────────────

export function DashboardTab({
  onOpenSingletonTab,
  onOpenTab,
  isVisible = true,
}: {
  onOpenSingletonTab: (type: TabType, pendingEvent?: string) => void;
  onOpenTab: (host: Host, type: TabType) => void;
  /** When false, pause dashboard metrics refresh while the tab stays mounted. */
  isVisible?: boolean;
}) {
  const registeredCards = useRegisteredDashboardCards();
  const layoutPrefs = usePluginUiPreferences<{
    dashboardSlots?: string[];
    dashboardGrid?: string[];
  }>();
  // Until the saved preferences arrive, a new browser must not save over them.
  const prefsLoaded = useUiPreferencesContext()?.loaded ?? true;
  const registeredIds = registeredCards.map((card) => card.id).join(",");
  // How tall the view is, so an unarranged dashboard fills it.
  const [viewElement, viewRef] = useState<HTMLDivElement | null>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const element = viewElement;
    if (!element) return;
    // Never more than the window, so a container that grows with the grid
    // cannot make the grid grow again.
    const update = () =>
      setRoom(Math.min(element.clientHeight, window.innerHeight));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [viewElement]);
  const auto = useMemo(
    () => defaultGrid(registeredIds.split(","), room),
    [registeredIds, room],
  );
  // Layouts that only ever were a default, the old two column ones too, so
  // nobody who never arranged their dashboard keeps an old default.
  const defaults = useMemo(
    () => [
      defaultGrid([]),
      defaultGrid(registeredIds.split(",")),
      gridFromColumns(DEFAULT_SLOTS),
      gridFromColumns(autoSlots(DEFAULT_SLOTS, registeredIds.split(","))),
      gridFromColumns(autoSlots(DEFAULT_SLOTS, AUTO_FIRST_CARDS)),
    ],
    [registeredIds],
  );
  const isDefault = (grid: GridCard[]) =>
    defaults.some((entry) => sameGrid(grid, entry));
  const { t, language } = useTranslation();
  const confirm = useConfirm();
  const { initialLoadComplete } = useServerStatusMeta();
  // Nothing checks hosts, so the status card would show them checking forever.
  const checksOff = useStatusChecksOff();
  const statusLoading = !initialLoadComplete;

  const [cards, setCards] = useState<GridCard[]>(() => {
    const cached = readCachedGrid();
    if (cached) return cached;
    const old = readOldSlots();
    return old ? gridFromColumns(old) : defaultGrid([]);
  });
  // Until someone moves, resizes or adds a card the dashboard is the default,
  // worked out for the current view each time, and nothing is saved.
  const [arranged, setArranged] = useState(
    () => !!readCachedGrid() || !!readOldSlots(),
  );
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
    setCards(next(shownRef.current));
    setArranged(true);
  };

  // Picking an interface preset writes an old style layout, so convert it
  // without waiting for a remount.
  useEffect(() => {
    const handler = () => {
      const old = readOldSlots();
      if (!old) return;
      setCards(gridFromColumns(old));
      setArranged(true);
    };
    window.addEventListener("dashboardSlotsChanged", handler);
    return () => window.removeEventListener("dashboardSlotsChanged", handler);
  }, []);

  const [editMode, setEditMode] = useState(false);

  // The saved layout follows the user. An old two column layout, saved in
  // preferences or only in this browser, moves over once, and a dashboard
  // nobody arranged stays automatic, so new plugin cards appear on it.
  const savedGrid = layoutPrefs.values.dashboardGrid;
  const savedLines = layoutPrefs.values.dashboardSlots;
  const savedKey = JSON.stringify([savedGrid ?? null, savedLines ?? null]);
  useEffect(() => {
    if (!prefsLoaded) return;
    const grid = decodeGrid(savedGrid);
    if (grid) {
      setCards((current) => (sameGrid(current, grid) ? current : grid));
      setArranged(!isDefault(grid));
      return;
    }
    const old = decodeSlots(savedLines);
    if (old) {
      const moved = gridFromColumns(old);
      setCards(moved);
      setArranged(!isDefault(moved));
      return;
    }
    // A layout kept only in this browser by an older version that was just
    // a default is not one anybody arranged.
    setArranged((current) => current && !isDefault(cards));
    // savedKey stands in for the saved lines, whose identity changes each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey, auto, prefsLoaded]);

  useEffect(() => {
    if (!prefsLoaded) return;
    const isAuto = !arranged && !merged;
    const lines = isAuto ? null : encodeGrid(shown);
    if (JSON.stringify(lines) !== JSON.stringify(savedGrid ?? null)) {
      layoutPrefs.set("dashboardGrid", lines);
    }
    // The old lines are only read once to move them over.
    if (lines && savedLines) layoutPrefs.set("dashboardSlots", null);
    try {
      if (isAuto) localStorage.removeItem(GRID_KEY);
      else localStorage.setItem(GRID_KEY, JSON.stringify(shown));
      localStorage.removeItem(OLD_KEY);
    } catch {
      /* ignore */
    }
    // layoutPrefs is a new object each render; savedKey covers what it holds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, arranged, merged, savedKey, prefsLoaded]);

  // The phone app still reads the Homepage's own layout.
  const syncHomepage = homepage.syncLayout;
  useEffect(() => {
    if (prefsLoaded) syncHomepage(shown);
  }, [shown, prefsLoaded, syncHomepage]);

  const [configHosts, setHosts] = useState<Host[]>([]);
  const { statuses, getStatus } = useServerStatus();
  const hosts = useMemo(
    () => withLiveHostStatus(configHosts, getStatus),
    // statuses changes identity whenever a host's status changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [configHosts, statuses, getStatus],
  );
  const [isAdmin, setIsAdmin] = useState(false);
  const [uptimeFormatted, setUptimeFormatted] = useState("");
  const [versionText, setVersionText] = useState("");
  const [versionStatus, setVersionStatus] =
    useState<VersionStatus>("up_to_date");
  const [releaseUrl, setReleaseUrl] = useState("");
  const [dbHealth, setDbHealth] = useState<"healthy" | "error">("healthy");
  const [credentialCount, setCredentialCount] = useState(0);
  const [activity, setActivity] = useState<RecentActivityItem[]>([]);
  const [hostStatusSort, setHostStatusSort] = useState<SortKey>(() => {
    try {
      const saved = localStorage.getItem("dashboardTab.hostStatusSort");
      return HOST_STATUS_SORTS.includes(saved as SortKey)
        ? (saved as SortKey)
        : "default";
    } catch {
      return "default";
    }
  });
  const statusCheckHosts = sortHostTree(
    {
      name: "",
      children: checksOff ? [] : hosts.filter(isStatusCheckEnabled),
    },
    hostStatusSort,
  ).children as Host[];

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      const raw = await getSSHHosts().catch(() => []);
      if (mounted) setHosts(raw.map(sshHostToHost));
    };
    load();

    getUserInfo()
      .then((info) => {
        // A desktop on its own has one implicit user and nothing to
        // administer; linked, it is an admin when the server account is.
        setIsAdmin(isElectron() ? !!info.linked?.isAdmin : !!info.is_admin);
      })
      .catch(() => {});
    getUptime()
      .then((u) => setUptimeFormatted(u.formatted))
      .catch(() => {});
    getVersionInfo()
      .then((info) => {
        setVersionText(info.localVersion ?? "");
        setVersionStatus(info.status ?? "unknown");
        setReleaseUrl(releaseUrlFrom(info));
      })
      .catch(() => {});
    getDatabaseHealth()
      .then((health) => {
        setDbHealth(
          health.status === "ok" || health.status === "healthy"
            ? "healthy"
            : "error",
        );
      })
      .catch(() => {
        setDbHealth("error");
      });
    getRecentActivity(50)
      .then(setActivity)
      .catch(() => {});
    getCredentials()
      .then((res) =>
        setCredentialCount(
          Array.isArray(res)
            ? res.length
            : Array.isArray(res?.credentials)
              ? res.credentials.length
              : 0,
        ),
      )
      .catch(() => {});

    if (!isVisible) {
      return () => {
        mounted = false;
      };
    }

    const hostsInterval = setInterval(async () => {
      if (document.visibilityState === "hidden") return;
      const raw = await getSSHHosts().catch(() => []);
      if (mounted) setHosts(raw.map(sshHostToHost));
    }, 30000);

    return () => {
      mounted = false;
      clearInterval(hostsInterval);
    };
  }, [isVisible]);

  const handleClearActivity = async () => {
    const ok = await confirm({
      title: t("dashboardTab.clearActivityConfirm"),
      confirmLabel: t("dashboardTab.clear"),
    });
    if (!ok) return;
    try {
      await resetRecentActivity();
      setActivity([]);
    } catch {
      toast.error(t("dashboardTab.clearFailed"));
    }
  };

  const todayLabel = new Date().toLocaleDateString(language, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const isMobile = useIsMobile();

  const labels: Record<string, string> = {
    stats_bar: t("dashboard.serverOverview"),
    counters_bar: t("dashboard.serverStats"),
    quick_actions: t("dashboard.quickActions"),
    host_status: t("dashboardTab.hostStatus"),
    recent_activity: t("dashboard.recentActivity"),
    ...Object.fromEntries(
      registeredCards.map((card) => [card.id, t(card.titleKey)]),
    ),
  };

  const metaFor = (id: string): CardMeta => {
    const core = CORE_CARD_META[id];
    if (core)
      return {
        label: labels[id] ?? id,
        icon: core.icon,
        frame: core.frame,
        action:
          id === "host_status" && statusCheckHosts.length > 1 ? (
            <Select2
              value={hostStatusSort}
              aria-label={t("hosts.sortHosts")}
              onChange={(e) => {
                const key = e.target.value as SortKey;
                setHostStatusSort(key);
                try {
                  localStorage.setItem("dashboardTab.hostStatusSort", key);
                } catch {
                  /* ignore */
                }
              }}
              className="h-6 border border-border bg-(--field) px-1.5 text-[10px] outline-none focus:ring-1 focus:ring-ring"
            >
              {HOST_STATUS_SORTS.map((key) => (
                <option key={key} value={key}>
                  {t(HOST_STATUS_SORT_LABELS[key]!)}
                </option>
              ))}
            </Select2>
          ) : id === "recent_activity" && activity.length > 0 ? (
            <button
              type="button"
              onClick={() => void handleClearActivity()}
              className="text-[10px] font-medium text-accent-brand hover:underline"
            >
              {t("dashboardTab.clear")}
            </button>
          ) : undefined,
      };
    const registered = getRegisteredDashboardCard(id);
    return {
      label: labels[id] ?? id,
      icon: LayoutGrid,
      frame: registered?.frame ?? "bare",
    };
  };

  const renderCard = (card: GridCard) => {
    switch (card.id) {
      case "stats_bar":
        return (
          <StatsStrip
            hosts={hosts}
            uptimeFormatted={uptimeFormatted}
            versionText={versionText}
            versionStatus={versionStatus}
            releaseUrl={releaseUrl}
            dbHealth={dbHealth}
          />
        );
      case "counters_bar":
        return (
          <CountersStrip
            hosts={hosts}
            credentialCount={credentialCount}
            onOpenSingletonTab={onOpenSingletonTab}
          />
        );
      case "quick_actions":
        return (
          <QuickActions
            onOpenSingletonTab={onOpenSingletonTab}
            hosts={hosts}
            onOpenTab={onOpenTab}
            isAdmin={isAdmin}
          />
        );
      case "host_status":
        return (
          <HostStatusList
            hosts={statusCheckHosts}
            onOpenTab={onOpenTab}
            statusLoading={statusLoading}
          />
        );
      case "recent_activity":
        return (
          <RecentActivityList
            activity={activity}
            hosts={hosts}
            onOpenTab={onOpenTab}
            statusLoading={statusLoading}
          />
        );
      default:
        return (
          <PluginCardSlot
            id={card.id}
            isVisible={isVisible}
            onOpenSingletonTab={onOpenSingletonTab}
            config={card.config}
            setConfig={(config) =>
              change((prev) =>
                prev.map((entry) =>
                  entry.key === card.key ? { ...entry, config } : entry,
                ),
              )
            }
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
  }));
  const applyGrid = (next: TileSlot[]) =>
    change((prev) => {
      const old = new Map(prev.map((card) => [card.key, card]));
      return next
        .map((slot) => {
          const card = old.get(slot.id);
          return card
            ? { ...card, x: slot.x, y: slot.y, w: slot.w, h: slot.h ?? null }
            : null;
        })
        .filter((card): card is GridCard => !!card);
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

  const pickerEntries = useMemo((): TilePickerEntry[] => {
    const placedIds = new Set(shown.map((card) => card.id));
    const fromPlugins = t("dashboardTab.fromPlugins");
    const builtin = t("dashboard.title");
    const out: TilePickerEntry[] = DASHBOARD_CARDS.map((card) => ({
      id: card.id as string,
      title: labels[card.id] ?? card.id,
      group: builtin,
      kind: "card",
      placed: placedIds.has(card.id),
    }));
    for (const card of registeredCards) {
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
        title: t(card.titleKey),
        // One group per app, so the picker reads as a list of apps.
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
    change((prev) => {
      const next = appendTile(
        prev.map((card) => ({
          id: card.key,
          x: card.x,
          y: card.y,
          w: card.w,
          h: card.h,
        })),
        { id: key, w: added.w, h: added.h },
      );
      const placed = next[next.length - 1];
      return [
        ...prev,
        {
          key,
          id: HOMEPAGE_CARD,
          x: placed.x,
          y: placed.y,
          w: placed.w,
          h: placed.h ?? null,
        },
      ];
    });
  };

  const handleAdd = (picked: TilePickerEntry) => {
    const [cardId, entryKey] = picked.id.split(ENTRY_SEP);
    if (cardId === HOMEPAGE_CARD) {
      void addWidget(entryKey);
      return;
    }
    const registered = getRegisteredDashboardCard(cardId);
    const entry = entryKey
      ? entries[cardId]?.find((item) => item.key === entryKey)
      : undefined;
    const size = entry?.defaultSize ?? registered?.defaultSize;
    const w = size?.w ?? (registered?.defaultPanel === "side" ? 4 : 8);
    const h =
      size?.h ??
      registered?.defaultHeight ??
      (cardId === "host_status" || cardId === "recent_activity" ? 360 : 200);
    const key = `${cardId}_${Date.now()}`;
    const next = appendTile(slots, { id: key, w, h });
    const placed = next[next.length - 1];
    change((prev) => [
      ...prev,
      {
        key,
        id: cardId,
        x: placed.x,
        y: placed.y,
        w: placed.w,
        h: placed.h ?? null,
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
    setArranged(false);
    layoutPrefs.set("dashboardGrid", null);
    layoutPrefs.set("dashboardSlots", null);
    setEditMode(false);
    try {
      localStorage.removeItem(GRID_KEY);
      localStorage.removeItem(OLD_KEY);
      localStorage.removeItem("dashboardTab.mainWidthPct");
    } catch {
      /* ignore */
    }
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
    const meta = metaFor(card.id);
    const Icon = pluginIcon(meta.icon);
    return (
      <TileFrame
        // Cards on the right, where the side column was, keep its tint.
        className={
          card.x > 0 && card.x + card.w === 12 ? "bg-surface-dim/40" : undefined
        }
        title={card.title ?? meta.label}
        icon={<Icon />}
        bare={meta.frame === "bare" && !editMode}
        actions={editMode ? undefined : meta.action}
      >
        {renderCard(card)}
      </TileFrame>
    );
  };

  const links = [
    {
      href: "https://github.com/Termix-SSH/Termix",
      label: t("dashboard.github"),
    },
    {
      href: reportCoreIssueUrl(APP_VERSION),
      label: t("dashboard.reportBug"),
      open: openBugReport,
    },
    {
      href: "https://discord.com/invite/jVQGdvHDrf",
      label: t("dashboard.discord"),
    },
    { href: docsUrl(), label: t("dashboard.docs") },
    { href: "https://donate.termix.site/", label: t("dashboard.donate") },
  ];

  return (
    <PanelShell
      icon={<LayoutGrid className="size-4" />}
      title={t("dashboard.title")}
      status={todayLabel}
      scroll={false}
      docs={docsUrl("dashboard")}
      actions={
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                title={t("dashboardTab.help")}
                aria-label={t("dashboardTab.help")}
              >
                <CircleHelp className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="text-xs min-w-44">
              {links.map((link) => (
                <DropdownMenuItem
                  key={link.href}
                  onClick={() =>
                    "open" in link && link.open
                      ? link.open()
                      : window.open(link.href, "_blank", "noreferrer")
                  }
                >
                  {link.label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem disabled>
                {t("dashboardTab.commandPalette")}
                <Kbd className="ml-auto h-4">⇧⇧</Kbd>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="ghost"
            size="icon-sm"
            title={
              editMode ? t("dashboardTab.done") : t("dashboard.customizeLayout")
            }
            aria-label={
              editMode ? t("dashboardTab.done") : t("dashboard.customizeLayout")
            }
            className={editMode ? "text-accent-brand" : ""}
            onClick={() => setEditMode((v) => !v)}
          >
            {editMode ? (
              <Check className="size-4" />
            ) : (
              <Pencil className="size-4" />
            )}
          </Button>
        </>
      }
    >
      {editMode && (
        <TileEditBar
          onReset={() => void handleReset()}
          onDone={() => setEditMode(false)}
        >
          <span className="hidden lg:inline">
            {t("dashboardTab.dragToReorder")}
          </span>
        </TileEditBar>
      )}
      <div
        ref={viewRef}
        className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto thin-scrollbar"
      >
        <CardGrid
          slots={slots}
          editMode={editMode}
          renderCard={renderTile}
          cardLabel={tileLabel}
          onChange={(next) => void onGridChange(next)}
          pickerEntries={isMobile ? undefined : pickerEntries}
          onAdd={handleAdd}
          empty={t("dashboardTab.dropHere")}
        />
      </div>
      {homepage.dialog}
    </PanelShell>
  );
}
