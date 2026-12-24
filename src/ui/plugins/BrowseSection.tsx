import "@/i18n/parts/plugin-capabilities";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon, PlugIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { Card } from "@/components/card";
import { EmptyState } from "@/components/empty-state";
import { type DataColumn } from "@/components/data-view";
import { DownloadCount, SourceBadge } from "./plugin-bits";
import { AdoptionLine, CommunityOffLine } from "./adoption-bits";
import {
  hasSourceBadge,
  isSevere,
  matchesQuery,
  orderByRisk,
  pageOf,
  sortPlugins,
  type PluginEntry,
  type SortKey,
} from "./plugin-model";
import { type PluginsManager } from "./use-plugins-manager";
import { DocsLink } from "@/components/docs-link";
import {
  ActiveFilters,
  CardHead,
  FilterRail,
  FilteredLayout,
  Group,
  NameCell,
  Pager,
  PluginCollection,
  RailToggle,
  SortSelect,
  Toolbar,
} from "./plugin-list";
import {
  type Layout,
  useStoredChoice,
  stop,
  type Facets,
  NO_FACETS,
  applyFacets,
  activeFacets,
  PAGE_SIZES,
  type PageSize,
  usePage,
} from "./plugin-list-state";

export function BrowseSection({
  plugins,
  manager,
  query,
  onQuery,
  onOpen,
  layout,
  layoutControls,
}: {
  plugins: PluginEntry[];
  manager: PluginsManager;
  query: string;
  onQuery: (v: string) => void;
  onOpen: (id: string) => void;
  layout: Layout;
  layoutControls: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [facets, setFacets] = useState<Facets>(NO_FACETS);
  const [sort, setSort] = useState<SortKey>("popular");
  const [installedChoice, setInstalledChoice] = useStoredChoice(
    "pluginsTab.browseInstalled",
    ["hide", "show"],
    "hide",
  );
  const [unsupportedChoice, setUnsupportedChoice] = useStoredChoice(
    "pluginsTab.browseUnsupported",
    ["hide", "show"],
    "hide",
  );
  const [pageSize, setPageSize] = useStoredChoice<PageSize>(
    "pluginsTab.pageSize",
    PAGE_SIZES,
    "24",
  );
  const scroller = useRef<HTMLDivElement>(null);
  const showInstalled = installedChoice === "show";
  const showUnsupported = unsupportedChoice === "show";
  const registries = manager.registries.filter((r) => r.id !== "official");
  const [oldOnly, setOldOnly] = useState(false);
  const unsupportedCount = plugins.filter(
    (p) => p.unsupported && !p.installed,
  ).length;

  const searched = plugins.filter(
    (p) =>
      (!oldOnly || p.maintained === false) &&
      (showInstalled || !p.installed) &&
      (showUnsupported || !p.unsupported || p.installed) &&
      matchesQuery(p, query),
  );
  // Old official plugins nobody looks after go last, in their own group.
  const sorted = sortPlugins(applyFacets(searched, facets), sort);
  const rows = [
    ...sorted.filter((p) => p.maintained !== false),
    ...sorted.filter((p) => p.maintained === false),
  ];
  const unmaintainedCount = rows.filter((p) => p.maintained === false).length;
  const [page, setPage] = usePage(
    JSON.stringify([
      query,
      facets,
      sort,
      showInstalled,
      showUnsupported,
      oldOnly,
    ]),
  );
  const paged = pageOf(rows, page, Number(pageSize));
  const pagedMaintained = paged.items.filter((p) => p.maintained !== false);
  const pagedUnmaintained = paged.items.filter((p) => p.maintained === false);
  const collection = (items: PluginEntry[]) => (
    <PluginCollection
      plugins={items}
      layout={layout}
      renderCard={(p) => (
        <BrowseCard plugin={p} manager={manager} onOpen={() => onOpen(p.id)} />
      )}
      listColumns={listColumns}
      onOpen={onOpen}
    />
  );
  const goTo = (next: number) => {
    setPage(next);
    if (scroller.current) scroller.current.scrollTop = 0;
  };

  const allInstalledHidden =
    !showInstalled && plugins.length > 0 && plugins.every((p) => p.installed);

  const listColumns: DataColumn<PluginEntry>[] = [
    {
      key: "name",
      header: t("plugins.manager.table.name"),
      width: "minmax(0,1.3fr)",
      cell: (p) => (
        <NameCell manager={manager} plugin={p} muted={p.unsupported} />
      ),
    },
    {
      key: "category",
      header: t("plugins.manager.table.category"),
      width: "var(--tmx-compact-list)",
      hideBelow: "lg",
      cell: (p) => <span className="text-fg-dim">{p.category ?? ""}</span>,
    },
    {
      key: "downloads",
      header: t("plugins.manager.table.downloads"),
      width: "var(--tmx-compact-list)",
      hideBelow: "lg",
      cell: (p) => (
        <span className="text-fg-dim">
          <DownloadCount count={p.downloads} />
        </span>
      ),
    },
    {
      key: "version",
      header: t("plugins.manager.table.version"),
      width: "var(--tmx-short-field)",
      cell: (p) => (
        <span className="tabular-nums text-fg-dim">
          {p.latestVersion ? `v${p.latestVersion}` : ""}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      width: "var(--tmx-form-label)",
      align: "end",
      cell: (p) => <BrowseAction plugin={p} manager={manager} />,
    },
  ];

  return (
    <FilteredLayout
      activeCount={activeFacets(facets)}
      scrollRef={scroller}
      rail={
        <FilterRail
          rows={searched}
          facets={facets}
          onFacets={setFacets}
          registries={registries}
        >
          <RailToggle
            label={t("plugins.manager.showInstalled")}
            checked={showInstalled}
            onChange={(v) => setInstalledChoice(v ? "show" : "hide")}
          />
          {plugins.some((p) => p.maintained === false) && (
            <RailToggle
              label={t("plugins.manager.groups.unmaintained")}
              checked={oldOnly}
              onChange={setOldOnly}
            />
          )}
          {unsupportedCount > 0 && (
            <RailToggle
              label={t("plugins.manager.showUnsupported", {
                count: unsupportedCount,
              })}
              hint={t("plugins.manager.showUnsupportedHint")}
              checked={showUnsupported}
              onChange={(v) => setUnsupportedChoice(v ? "show" : "hide")}
            />
          )}
        </FilterRail>
      }
    >
      {(filtersButton) => (
        <div className="flex flex-col">
          <Toolbar
            query={query}
            onQuery={onQuery}
            placeholder={t("plugins.manager.searchPlugins")}
          >
            {filtersButton}
            <div className="ms-auto flex flex-wrap items-center gap-2">
              <SortSelect value={sort} onChange={setSort} />
              {layoutControls}
            </div>
          </Toolbar>

          <ActiveFilters
            facets={facets}
            onFacets={setFacets}
            registries={registries}
            shown={rows.length}
          />

          <CommunityOffLine manager={manager} />

          {rows.length === 0 ? (
            allInstalledHidden ? (
              <EmptyState
                icon={PlugIcon}
                title={t("plugins.manager.allInstalled")}
                hint={t("plugins.manager.allInstalledHint")}
              />
            ) : (
              <EmptyState
                icon={PlugIcon}
                title={t("plugins.manager.nothingHere")}
                hint={
                  plugins.length === 0
                    ? undefined
                    : t("plugins.manager.nothingHereHint")
                }
              />
            )
          ) : (
            <>
              {pagedMaintained.length > 0 && collection(pagedMaintained)}
              {pagedUnmaintained.length > 0 && (
                <Group
                  title={t("plugins.manager.groups.unmaintained")}
                  count={unmaintainedCount}
                  hint={t("plugins.manager.unmaintained.explain")}
                >
                  {collection(pagedUnmaintained)}
                </Group>
              )}
            </>
          )}

          <Pager
            page={paged.page}
            pages={paged.pages}
            total={rows.length}
            size={pageSize}
            onPage={goTo}
            onSize={(next) => {
              setPageSize(next);
              goTo(1);
            }}
          />

          <p className="px-3 py-2 text-small text-fg-dim">
            {t("plugins.manager.registries.browseHint")}{" "}
            <DocsLink core="communityRegistry" className="text-small">
              {t("plugins.manager.communitySubmit")}
            </DocsLink>
          </p>
        </div>
      )}
    </FilteredLayout>
  );
}

export function BrowseCard({
  plugin,
  manager,
  onOpen,
}: {
  plugin: PluginEntry;
  manager: PluginsManager;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const severe = orderByRisk(plugin.capabilities).filter(isSevere);

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <CardHead
        plugin={plugin}
        muted={plugin.unsupported}
        onOpen={onOpen}
        facts={
          <>
            {hasSourceBadge(plugin.source) && (
              <SourceBadge
                source={plugin.source}
                registryName={plugin.registryName}
              />
            )}
            {plugin.author && <span>{plugin.author}</span>}
            {plugin.latestVersion && <span>v{plugin.latestVersion}</span>}
            {plugin.category && <span>{plugin.category}</span>}
            <DownloadCount count={plugin.downloads} />
          </>
        }
      />
      <AdoptionLine plugin={plugin} manager={manager} className="px-3 pb-2" />
      <div className="flex items-center gap-2 px-3 pb-2">
        <span className="min-w-0 flex-1 truncate text-small text-fg-dim">
          {plugin.unsupported && !plugin.installed
            ? ""
            : severe.length > 0
              ? t(`plugins.capabilities.${severe[0]}.title`, {
                  defaultValue: severe[0],
                  nsSeparator: false,
                })
              : t("plugins.manager.noServerAccess")}
        </span>
        <BrowseAction plugin={plugin} manager={manager} />
      </div>
    </Card>
  );
}

export function BrowseAction({
  plugin,
  manager,
}: {
  plugin: PluginEntry;
  manager: PluginsManager;
}) {
  const { t } = useTranslation();
  const busy = manager.busy.has(plugin.id) || manager.busy.has("*");
  return (
    <div
      className="flex flex-wrap items-center justify-end gap-2"
      onClick={stop}
    >
      <DocsLink href={plugin.docs} variant="icon" className="size-6" />
      {plugin.installed ? (
        <span className="flex shrink-0 items-center gap-1 text-small font-strong text-link">
          <CheckIcon className="size-3" />
          {t("plugins.manager.installedBadge")}
        </span>
      ) : plugin.unsupported ? (
        <span
          className="shrink-0 text-small text-fg-dim"
          title={t("plugins.manager.unsupportedHint")}
        >
          {plugin.needsTermix
            ? t("plugins.manager.needsTermix", { range: plugin.needsTermix })
            : t("plugins.manager.unsupported")}
        </span>
      ) : (
        <Button
          variant="ghost"
          size="xs"
          disabled={busy || manager.managedByServer || !plugin.latestVersion}
          onClick={() => manager.requestInstall(plugin)}
          className="text-link hover:text-link"
        >
          {t("plugins.manager.install")}
        </Button>
      )}
    </div>
  );
}
