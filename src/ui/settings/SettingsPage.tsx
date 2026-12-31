import * as React from "react";
import { useTranslation } from "react-i18next";
import { ListDetailLayout } from "@/components/layouts/layouts";
import { ListRow } from "@/components/list";
import { SearchBox } from "@/components/search-box";
import { usePluginDocsUrl } from "@/components/use-plugin-docs-url";
import { Block, PlaceBody, PlaceLoading } from "./parts";
import { PlaceGate } from "./PlaceGate";
import { PlaceDocsContext } from "@/settings/parts-context";
import { EmptyState } from "@/components/empty-state";
import { PluginIcon } from "@/plugin-frame/frame-plugin-icon";
import { CardIconContext } from "@/components/card-icon-context";
import { pluginName } from "@/lib/plugin-i18n";
import { isElectron } from "@/lib/electron";
import { usePermissions } from "@/hooks/use-permissions";
import { useInstalledPlugins } from "@/hooks/use-installed-plugins";
import { usePagePins } from "@/shell/frame/pages";
import type { UserPreferences } from "@/api/open-tabs-api";
import type { Host } from "@/types/ui-types";
import { hasSettingsPage } from "./settings-fields-util";
import {
  PLACES,
  canSeePlace,
  getPlace,
  groupOf,
  labelKeyOf,
  type PlaceGroup,
  type Viewer,
} from "./places";
import { resolveSection } from "./old-ids";
import { searchItems, searchSettings, type SearchItem } from "./search";
import { SettingsContext, type SettingsContextValue } from "./context";
import { viewFor } from "./place-views";
import { PluginPlace } from "@/settings/PluginPlace";

export interface SettingsPageProps {
  section?: string;
  /** Changes on every open request, so asking for the same page again still goes there. */
  sectionAt?: string | number;
  /** A setting to jump to, as "id@nonce". */
  reveal?: string;
  username: string;
  isAdmin: boolean;
  onLogout?: () => void;
  userPrefs?: UserPreferences;
  onPrefsChange?: (prefs: Partial<UserPreferences>) => void;
  onOpenHostTab?: (host: Host) => void;
}

const GROUPS: PlaceGroup[] = ["you", "server", "plugins"];

/** Opens the Advanced fold around a row, scrolls to it and marks it. */
function revealSetting(root: HTMLElement | null, id: string): boolean {
  // Rows still move while the place loads.
  if (root?.querySelector("[data-place-loading]")) return false;
  let el = root?.querySelector<HTMLElement>(
    `[data-setting="${CSS.escape(id)}"]`,
  );
  if (el?.dataset.requires)
    el = root?.querySelector<HTMLElement>(
      `[data-setting="${CSS.escape(el.dataset.requires)}"]`,
    );
  if (!el) return false;
  const fold = el.closest("details");
  if (fold && !fold.open) fold.open = true;
  root
    ?.querySelectorAll("[data-found]")
    .forEach((other) => other.removeAttribute("data-found"));
  el.setAttribute("data-found", "");
  el.scrollIntoView?.({ block: "center" });
  return true;
}

/** Everything that can be set, one place at a time, with search over all of it. */
export function SettingsPage(props: SettingsPageProps) {
  const { section, sectionAt, reveal, isAdmin } = props;
  const { t } = useTranslation();
  const { has } = usePermissions();
  const plugins = useInstalledPlugins();
  const { pinned } = usePagePins();
  const viewer: Viewer = React.useMemo(
    () => ({ isAdmin, isDesktop: isElectron(), has }),
    [isAdmin, has],
  );

  const places = PLACES.filter((place) => canSeePlace(place, viewer));
  const pluginPages = plugins
    .filter((plugin) => !plugin.builtIn && hasSettingsPage(plugin, isAdmin))
    .sort((a, b) => {
      const pa = pinned.includes(a.id) ? 0 : 1;
      const pb = pinned.includes(b.id) ? 0 : 1;
      return pa - pb || pluginName(t, a).localeCompare(pluginName(t, b));
    });

  const [current, setCurrent] = React.useState(
    () => resolveSection(section, isAdmin).place,
  );
  const [target, setTarget] = React.useState<string | undefined>(
    () => resolveSection(section, isAdmin).setting ?? reveal?.split("@")[0],
  );
  const [request, repeat] = React.useReducer((n: number) => n + 1, 0);
  const [query, setQuery] = React.useState("");
  const [showDetail, setShowDetail] = React.useState(!!section);
  const detailRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!section && !reveal) return;
    const next = resolveSection(section, isAdmin);
    setCurrent(next.place);
    setTarget(next.setting ?? reveal?.split("@")[0]);
    repeat();
    setShowDetail(true);
  }, [section, sectionAt, reveal, isAdmin]);

  // Places load their values first, so the row may take a moment to appear.
  React.useEffect(() => {
    if (!target) return;
    let tries = 0;
    let timer = 0;
    const attempt = () => {
      if (revealSetting(detailRef.current, target)) return;
      if (++tries < 35) timer = window.setTimeout(attempt, 120);
    };
    timer = window.setTimeout(attempt, 0);
    return () => window.clearTimeout(timer);
  }, [target, current, request]);

  const known =
    !!getPlace(current) && places.some((place) => place.id === current);
  const pluginId = current.startsWith("plugin:")
    ? current.slice("plugin:".length)
    : null;
  const plugin = pluginId
    ? pluginPages.find((entry) => entry.id === pluginId)
    : undefined;
  const placeId = known || plugin ? current : "account";

  const go = React.useCallback((place: string, setting?: string) => {
    setCurrent(place);
    setTarget(setting);
    repeat();
    setShowDetail(true);
    detailRef.current?.scrollTo?.({ top: 0 });
  }, []);

  const context: SettingsContextValue = React.useMemo(
    () => ({ ...props, go, viewer, target, request }),
    [props, go, viewer, target, request],
  );

  const items = React.useMemo(
    () =>
      query.trim()
        ? searchItems(
            viewer,
            plugins,
            pluginPages.map((entry) => entry.id),
          )
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pin order does not affect the settings search
    [query, viewer, plugins],
  );
  const hits = query.trim() ? searchSettings(items, query, t) : [];

  const placeLabel = (id: string) => {
    if (id.startsWith("plugin:")) {
      const entry = pluginPages.find((p) => `plugin:${p.id}` === id);
      return entry ? pluginName(t, entry) : id;
    }
    return t(`settings.place.${id}`);
  };

  const openHit = (hit: SearchItem) => go(hit.place, hit.entry.id);

  const list = query.trim() ? (
    hits.length ? (
      <div role="group" aria-label={t("settings.results")}>
        {hits.map((hit) => (
          <ListRow
            key={`${hit.place}/${hit.entry.id}`}
            title={t(labelKeyOf(hit.entry))}
            detail={placeLabel(hit.place)}
            onSelect={() => openHit(hit)}
          />
        ))}
      </div>
    ) : (
      <p className="px-3 py-2 text-normal text-fg-dim">
        {t("settings.noResults")}
      </p>
    )
  ) : (
    <div role="group" className="px-2" aria-label={t("settings.places")}>
      {GROUPS.map((group) => {
        const rows =
          group === "plugins"
            ? pluginPages.map((entry) => ({
                id: `plugin:${entry.id}`,
                label: pluginName(t, entry),
                icon: <PluginIcon name={entry.icon} />,
              }))
            : places
                .filter((place) => groupOf(place, viewer) === group)
                .map((place) => {
                  const Icon = place.icon;
                  return {
                    id: place.id,
                    label: t(`settings.place.${place.id}`),
                    icon: <Icon />,
                  };
                });
        if (!rows.length) return null;
        return (
          <div key={group} className="flex flex-col pb-2">
            <p className="px-2 pb-1 pt-2 text-small text-fg-dim">
              {t(`settings.group.${group}`)}
            </p>
            {rows.map((row) => (
              <ListRow
                key={row.id}
                navigation
                icon={row.icon}
                title={row.label}
                selected={row.id === placeId}
                onSelect={() => go(row.id)}
              />
            ))}
          </div>
        );
      })}
    </div>
  );

  const View = plugin ? null : viewFor(placeId);
  const PlaceIcon = getPlace(placeId)?.icon;
  const placeIcon = plugin ? (
    <PluginIcon name={plugin.icon} />
  ) : PlaceIcon ? (
    <PlaceIcon />
  ) : null;
  const docs = usePluginDocsUrl(plugin?.id);
  const placeCore = getPlace(placeId)?.docs;
  const placeDocs = React.useMemo(
    () => ({ core: placeCore, href: docs }),
    [placeCore, docs],
  );
  const detail = (
    <div
      data-settings-detail={placeId}
      ref={detailRef}
      // The Plugins page scrolls its own tables, never the whole pane.
      className={
        placeId === "plugins" ? "h-full min-h-0 overflow-clip" : "min-h-0"
      }
    >
      <PlaceDocsContext.Provider value={placeDocs}>
        <CardIconContext.Provider value={placeIcon}>
          <React.Suspense
            fallback={
              <PlaceBody>
                <Block title={placeLabel(placeId)}>
                  <PlaceLoading />
                </Block>
              </PlaceBody>
            }
          >
            {plugin ? (
              <PlaceGate key={plugin.id}>
                <PluginPlace plugin={plugin} />
              </PlaceGate>
            ) : !View ? (
              <EmptyState title={t("settings.nothingHere")} />
            ) : placeId === "plugins" ? (
              // Its list asks the registry, which can take a while.
              <View key={placeId} />
            ) : (
              <PlaceGate key={placeId}>
                <View />
              </PlaceGate>
            )}
          </React.Suspense>
        </CardIconContext.Provider>
      </PlaceDocsContext.Provider>
    </div>
  );

  return (
    <SettingsContext.Provider value={context}>
      <ListDetailLayout
        listHeader={
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder={t("settings.searchPlaceholder")}
            onKeyDown={(event) => {
              if (event.key === "Enter" && hits[0]) openHit(hits[0]);
            }}
          />
        }
        list={list}
        detail={detail}
        showDetail={showDetail}
        onBack={() => setShowDetail(false)}
      />
    </SettingsContext.Provider>
  );
}
