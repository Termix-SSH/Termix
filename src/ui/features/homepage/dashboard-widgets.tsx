import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { LoadingState } from "@/components/loading-state";
import { SlidersIcon } from "@/components/icons";
import { Card } from "@/components/card";
import { columnsFor, type CardPickerEntry } from "@/components/card-grid";
import { PluginViewPlaceholder } from "@/plugin-host/PluginViewPlaceholder";
import { withPluginContext } from "@/plugin-host/scope";
import { PluginScope } from "@/plugin-host/scope-boundaries";
import { lazyPart } from "@/lib/lazy-part";
import {
  createHomepageItem,
  deleteHomepageItem,
  getHomepageItems,
  getHomepageLayout,
  saveHomepageLayout,
  updateHomepageItem,
} from "./api";
import { homepageLayoutFromCards, type DashboardCard } from "./dashboard-merge";
import { getWidgetType, useWidgetTypes } from "./widgets/WidgetRegistry";
import { loadWidgets } from "./widgets/load-widgets";
import {
  GRID_SIZE,
  type CanvasWidget,
  type HomepageLayoutData,
  type WidgetTypeId,
} from "./types";

const FEATURE_ID = "homepage";
const SAVE_DELAY = 500;
const CATEGORIES = ["links", "info", "system", "monitoring"] as const;
const CATEGORY_LABEL = {
  links: "homepage.categoryLinks",
  info: "homepage.categoryInfo",
  system: "homepage.categorySystem",
  monitoring: "homepage.categoryMonitoring",
} as const;

/**
 * Widget types a dashboard card now covers. Placed ones keep working; they
 * are only left out of the Add card list.
 */
const MERGED_TYPES = new Map([
  ["host_status", "hosts"],
  ["recent_activity", "recent_activity"],
  ["termix_uptime", "fleet"],
  ["system_overview", "fleet"],
  ["notes", "markdown_notes"],
]);

export function widgetSize(widget: CanvasWidget) {
  return (
    getWidgetType(widget.typeId)?.defaultSize ?? {
      w: GRID_SIZE * 8,
      h: GRID_SIZE * 6,
    }
  );
}

/**
 * A widget saved without a setting, like one the API or an older version
 * made, gets the value a new one would have.
 */
function withDefaults(
  type: ReturnType<typeof getWidgetType>,
  config: unknown,
): Record<string, unknown> {
  return {
    ...(type?.defaultConfig as Record<string, unknown> | undefined),
    ...(config as Record<string, unknown>),
  };
}

const WidgetTile = withPluginContext(
  FEATURE_ID,
  function WidgetTile({
    widget,
    editing,
    onConfigUpdate,
    onSettings,
  }: {
    widget: CanvasWidget;
    editing: boolean;
    onConfigUpdate: (config: Record<string, unknown>) => void;
    onSettings: () => void;
  }) {
    const { t } = useTranslation(FEATURE_ID);
    // A plugin widget appears once its plugin starts.
    useWidgetTypes();
    const type = getWidgetType(widget.typeId);
    const Widget = type?.component;
    const config = useMemo(
      () => withDefaults(type, widget.config),
      [type, widget.config],
    );
    return (
      <Card flush className={editing ? "relative h-full pt-6" : "h-full"}>
        {editing && (
          <button
            type="button"
            onClick={onSettings}
            title={t("homepage.editWidget")}
            aria-label={t("homepage.editWidget")}
            className="absolute inset-s-1 top-1 z-10 p-1 text-fg-dim hover:text-fg"
          >
            <SlidersIcon className="size-icon" />
          </button>
        )}
        {Widget ? (
          // A widget that throws takes down its own tile only.
          <PluginScope pluginId={FEATURE_ID}>
            <Widget
              widget={widget}
              config={config}
              isReadOnly={editing}
              onConfigUpdate={onConfigUpdate}
            />
          </PluginScope>
        ) : (
          <PluginViewPlaceholder kind="card" viewId={widget.typeId} compact />
        )}
      </Card>
    );
  },
);

const EditDialog = lazyPart(async () => {
  const { WidgetEditDialog } = await import("./dialogs/WidgetEditDialog");
  return withPluginContext(FEATURE_ID, WidgetEditDialog);
});

interface WidgetState {
  /** Items and layout answered. False while loading or when they failed. */
  ready: boolean;
  items: CanvasWidget[];
  layout: HomepageLayoutData | null;
}

/**
 * The Homepage widgets the dashboard shows on its grid: the items, the
 * picker entries for each widget type, and adding, editing and removing.
 * Items stay in the Homepage's own table.
 */
export function useHomepageWidgets(editMode: boolean) {
  const { t } = useTranslation(FEATURE_ID);
  const types = useWidgetTypes();
  const [state, setState] = useState<WidgetState>({
    ready: false,
    items: [],
    layout: null,
  });
  const [editing, setEditing] = useState<CanvasWidget | null>(null);
  const [dialogKey, setDialogKey] = useState(0);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedLayout = useRef("");

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    Promise.all([getHomepageItems(), getHomepageLayout()])
      .then(async ([items, row]) => {
        // A widget whose code did not load shows its placeholder.
        if (items.length) await loadWidgets().catch(() => {});
        if (cancelled) return;
        savedLayout.current = JSON.stringify(row?.layout ?? null);
        setState({
          ready: true,
          items: items.map((item) => ({
            id: item.id,
            typeId: item.typeId as WidgetTypeId,
            title: item.title,
            config: parseConfig(item.config),
          })),
          layout: row?.layout ?? null,
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [attempt]);

  // The list of cards to add names every widget.
  useEffect(() => {
    if (editMode) void loadWidgets().catch(() => {});
  }, [editMode]);

  const byId = useMemo(
    () => new Map(state.items.map((item) => [item.id, item])),
    [state.items],
  );

  const syncLayout = useCallback(
    (cards: DashboardCard[]) => {
      if (!state.ready) return;
      const layout = homepageLayoutFromCards(cards);
      const text = JSON.stringify(layout);
      if (text === savedLayout.current) return;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        savedLayout.current = text;
        saveHomepageLayout(layout).catch(() => {});
      }, SAVE_DELAY);
    },
    [state.ready],
  );

  const add = useCallback(
    async (typeId: string) => {
      const type = getWidgetType(typeId as WidgetTypeId);
      if (!type) return null;
      const config = type.defaultConfig as Record<string, unknown>;
      const item = await createHomepageItem({
        typeId: typeId as WidgetTypeId,
        config,
      }).catch(() => null);
      if (!item) {
        toast.error(t("homepage.widgetAddFailed"));
        return null;
      }
      const widget: CanvasWidget = {
        id: item.id,
        typeId: typeId as WidgetTypeId,
        title: item.title,
        config,
      };
      setState((prev) => ({ ...prev, items: [...prev.items, widget] }));
      return {
        itemId: item.id,
        w: columnsFor(type.defaultSize.w),
        h: type.defaultSize.h,
      };
    },
    [t],
  );

  const update = useCallback(
    async (
      id: number,
      title: string | null,
      config: Record<string, unknown>,
    ) => {
      try {
        await updateHomepageItem(id, { title, config });
        setState((prev) => ({
          ...prev,
          items: prev.items.map((item) =>
            item.id === id ? { ...item, title, config } : item,
          ),
        }));
      } catch {
        toast.error(t("homepage.widgetSaveFailed"));
      }
    },
    [t],
  );

  // A widget that could not be deleted stays, and comes back on the grid.
  const remove = useCallback(
    async (ids: number[]) => {
      const results = await Promise.allSettled(ids.map(deleteHomepageItem));
      const gone = new Set(
        ids.filter((_, index) => results[index].status === "fulfilled"),
      );
      if (gone.size < ids.length) toast.error(t("homepage.widgetDeleteFailed"));
      setState((prev) => ({
        ...prev,
        items: prev.items.filter((item) => !gone.has(item.id)),
      }));
    },
    [t],
  );

  const typeLabel = useCallback(
    (typeId: string, fallback: string) =>
      t(`homepage.widgets.${typeId}.name`, { defaultValue: fallback }),
    [t],
  );

  const label = (itemId: number) => {
    const widget = byId.get(itemId);
    if (!widget) return String(itemId);
    return (
      widget.title ||
      typeLabel(
        widget.typeId,
        getWidgetType(widget.typeId)?.name ?? widget.typeId,
      )
    );
  };

  const pickerEntries = (entryId: (typeId: string) => string) =>
    CATEGORIES.flatMap((category) =>
      types
        .filter(
          (type) => type.category === category && !MERGED_TYPES.has(type.id),
        )
        .map((type): CardPickerEntry => ({
          id: entryId(type.id),
          title: typeLabel(type.id, type.name),
          description: t(`homepage.widgets.${type.id}.description`, {
            defaultValue: type.description,
          }),
          group: t(CATEGORY_LABEL[category]),
          kind: "card",
          icon: type.icon,
        })),
    );

  const waiting = () => (
    <Card className="h-full">
      {failed ? (
        <div
          role="alert"
          className="flex h-full flex-col items-center justify-center gap-2 text-center"
        >
          <span className="text-small text-fg-dim">
            {t("homepage.widgetsLoadFailed")}
          </span>
          <Button onClick={() => setAttempt((n) => n + 1)}>
            {t("homepage.retry")}
          </Button>
        </div>
      ) : (
        <LoadingState compact label={t("homepage.loadingWidget")} />
      )}
    </Card>
  );

  const render = (itemId: number, editMode: boolean) => {
    if (!state.ready) return waiting();
    const widget = byId.get(itemId);
    if (!widget) return null;
    return (
      <WidgetTile
        widget={widget}
        editing={editMode}
        onConfigUpdate={(config) =>
          void update(widget.id, widget.title, config)
        }
        onSettings={() => {
          const type = getWidgetType(widget.typeId);
          setEditing({ ...widget, config: withDefaults(type, widget.config) });
          setDialogKey((key) => key + 1);
        }}
      />
    );
  };

  const dialog = editing && (
    <EditDialog
      key={dialogKey}
      widget={editing}
      onSave={(id, title, config) => void update(id, title, config)}
      onClose={() => setEditing(null)}
    />
  );

  return {
    ready: state.ready,
    items: state.items,
    layout: state.layout,
    add,
    remove,
    label,
    pickerEntries,
    render,
    dialog,
    syncLayout,
    /** For the delete question, in the Homepage's own words. */
    deleteQuestion: t("homepage.deleteWidgetConfirm"),
  };
}

function parseConfig(text: string): Record<string, unknown> {
  try {
    const value = JSON.parse(text || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}
