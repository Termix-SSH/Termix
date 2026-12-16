import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Download,
  Puzzle,
  RotateCcw,
  Trash2,
  TriangleAlert,
  Upload,
} from "lucide-react";
import { Button } from "@/components/button";
import { Card } from "@/components/card";
import { EmptyState } from "@/components/empty-state";
import { type DataColumn } from "@/components/data-view";
import { StatusDot } from "@/components/status";
import { BetaBadge, SourceBadge, UnverifiedBadge } from "./plugin-bits";
import { AdoptionLine } from "./adoption-bits";
import { PluginMemoryCell, PluginMemorySummary } from "./PluginMemory";
import { usePluginMemory } from "./plugin-memory";
import {
  describeContributions,
  hasSourceBadge,
  matchesQuery,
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
  PluginCollection,
  PluginStatusLabel,
  SortSelect,
  StatusCell,
  Toolbar,
} from "./plugin-list";
import {
  type Layout,
  stop,
  type Facets,
  NO_FACETS,
  applyFacets,
  activeFacets,
} from "./plugin-list-state";

export function InstalledSection({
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
  const [sort, setSort] = useState<SortKey>("name");
  const [facets, setFacets] = useState<Facets>(NO_FACETS);
  const searched = plugins.filter((p) => matchesQuery(p, query));
  const rows = sortPlugins(applyFacets(searched, facets), sort);
  const running = rows.filter((p) => p.status === "running");
  const onServer = rows.filter((p) => p.status === "server");
  const stopped = rows.filter(
    (p) => p.status !== "running" && p.status !== "server",
  );
  const pending = plugins.filter((p) => p.updateAvailable && !p.pinnedVersion);
  const memory = usePluginMemory(!manager.managedByServer);

  const listColumns: DataColumn<PluginEntry>[] = [
    {
      key: "name",
      header: t("plugins.manager.table.name"),
      width: "minmax(0,1fr)",
      cell: (p) => (
        <NameCell manager={manager} plugin={p} muted={p.status !== "running"} />
      ),
    },
    {
      key: "version",
      header: t("plugins.manager.table.version"),
      width: "80px",
      cell: (p) => (
        <span className="tabular-nums text-muted-foreground">v{p.version}</span>
      ),
    },
    {
      key: "status",
      header: t("plugins.manager.table.status"),
      width: "140px",
      hideBelow: "md",
      cell: (p) => <StatusCell plugin={p} />,
    },
    ...(memory
      ? [
          {
            key: "memory",
            header: t("plugins.manager.table.memory"),
            width: "90px",
            hideBelow: "md" as const,
            cell: (p: PluginEntry) => (
              <PluginMemoryCell report={memory} pluginId={p.id} />
            ),
          },
        ]
      : []),
    {
      key: "actions",
      header: "",
      width: "150px",
      align: "end",
      cell: (p) => <InstalledRowActions plugin={p} manager={manager} />,
    },
  ];
  const collection = (items: PluginEntry[]) => (
    <PluginCollection
      plugins={items}
      layout={layout}
      renderCard={(p) => (
        <InstalledCard
          plugin={p}
          manager={manager}
          onOpen={() => onOpen(p.id)}
        />
      )}
      listColumns={listColumns}
      onOpen={onOpen}
    />
  );

  return (
    <FilteredLayout
      activeCount={activeFacets(facets)}
      rail={<FilterRail rows={searched} facets={facets} onFacets={setFacets} />}
    >
      {(filtersButton) => (
        <div className="flex flex-col">
          <Toolbar
            query={query}
            onQuery={onQuery}
            placeholder={t("plugins.manager.searchInstalled")}
          >
            {filtersButton}
            <div className="ml-auto flex items-center gap-2">
              <SortSelect value={sort} onChange={setSort} />
              {layoutControls}
              {manager.developerMode && !manager.signedOnly && (
                <UploadButton manager={manager} />
              )}
              <Button
                variant="outline"
                className="gap-1.5"
                disabled={
                  pending.length === 0 ||
                  manager.busy.size > 0 ||
                  manager.managedByServer
                }
                onClick={() => void manager.updateAll()}
              >
                <Download className="size-3.5" />
                {t("plugins.manager.updateAll")}
              </Button>
            </div>
          </Toolbar>

          <PluginMemorySummary report={memory} />

          {activeFacets(facets) > 0 && (
            <ActiveFilters
              facets={facets}
              onFacets={setFacets}
              shown={rows.length}
            />
          )}

          {rows.length === 0 ? (
            <EmptyState
              icon={Puzzle}
              title={
                plugins.length === 0
                  ? t("plugins.manager.noneInstalled")
                  : t("plugins.manager.nothingMatches")
              }
            />
          ) : (
            <>
              {running.length > 0 && (
                <Group
                  title={t("plugins.manager.groups.running")}
                  count={running.length}
                >
                  {collection(running)}
                </Group>
              )}
              {onServer.length > 0 && (
                <Group
                  title={t("plugins.manager.groups.onServer")}
                  count={onServer.length}
                >
                  {collection(onServer)}
                </Group>
              )}
              {stopped.length > 0 && (
                <Group
                  title={t("plugins.manager.groups.notRunning")}
                  count={stopped.length}
                >
                  {collection(stopped)}
                </Group>
              )}
            </>
          )}
        </div>
      )}
    </FilteredLayout>
  );
}

export function UploadButton({ manager }: { manager: PluginsManager }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".tmxplug,.sig"
        multiple
        className="hidden"
        onChange={(e) => {
          // A release's .sig can be picked with it, so it installs as official.
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          const file = files.find((f) => f.name.endsWith(".tmxplug"));
          const signature = files.find((f) => f.name.endsWith(".sig"));
          if (file) void manager.requestUpload(file, signature);
        }}
      />
      <Button
        variant="outline"
        className="gap-1.5"
        disabled={manager.busy.size > 0 || manager.managedByServer}
        onClick={() => input.current?.click()}
      >
        <Upload className="size-3.5" />
        {t("plugins.manager.developer.installFromFile")}
      </Button>
    </>
  );
}

export function InstalledCard({
  plugin,
  manager,
  onOpen,
}: {
  plugin: PluginEntry;
  manager: PluginsManager;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const running = plugin.status === "running";
  const failed = plugin.status === "failed" || plugin.status === "blocked";
  const busy = manager.busy.has(plugin.id) || manager.busy.has("*");
  const locked = manager.managedByServer;
  const adds = describeContributions(plugin.contributes)
    .slice(0, 3)
    .map((c) => t(`plugins.manager.contributes.${c.kind}`, { count: c.count }));

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <CardHead
        plugin={plugin}
        muted={!running}
        onOpen={onOpen}
        facts={
          <>
            {plugin.unverified && <UnverifiedBadge />}
            {hasSourceBadge(plugin.source) && (
              <SourceBadge
                source={plugin.source}
                registryName={plugin.registryName}
              />
            )}
            {plugin.isBeta && <BetaBadge />}
            {plugin.author && <span>{plugin.author}</span>}
            <span>v{plugin.version}</span>
            {adds.length > 0 && <span>{adds.join(", ")}</span>}
          </>
        }
      />
      <AdoptionLine plugin={plugin} manager={manager} className="px-3 pb-2" />

      <div className="flex items-center gap-1.5 px-3 pb-2.5">
        {failed ? (
          <span
            className="flex min-w-0 items-center gap-1.5 text-[11px] text-destructive"
            title={plugin.lastError ?? undefined}
          >
            <TriangleAlert className="size-3 shrink-0" />
            <span className="truncate">
              {plugin.status === "blocked"
                ? t("plugins.manager.status.blocked")
                : t("plugins.manager.status.failed")}
            </span>
          </span>
        ) : (
          <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
            <StatusDot tone={running ? "ok" : "idle"} className="size-1.5" />
            <span className="truncate">
              <PluginStatusLabel plugin={plugin} />
            </span>
          </span>
        )}
        <div className="flex-1" />
        {plugin.updateAvailable && !plugin.pinnedVersion && (
          <Button
            variant="outline"
            size="xs"
            className="gap-1 border-accent-brand/40 text-accent-brand hover:bg-accent-brand/10 hover:text-accent-brand dark:border-accent-brand/40 dark:bg-transparent dark:hover:bg-accent-brand/10"
            disabled={busy || locked}
            onClick={() => void manager.requestUpdate(plugin)}
          >
            <Download className="size-3" />
            {plugin.addedCapabilities.length > 0
              ? t("plugins.manager.reviewUpdate")
              : t("plugins.manager.updateTo", {
                  version: plugin.latestVersion,
                })}
          </Button>
        )}
        {failed ? (
          <Button
            variant="outline"
            size="xs"
            className="gap-1"
            disabled={busy || locked}
            onClick={() => void manager.retry(plugin)}
          >
            <RotateCcw className="size-3" />
            {t("plugins.manager.restart")}
          </Button>
        ) : (
          <Button
            variant="outline"
            size="xs"
            disabled={busy || plugin.managedByServer}
            onClick={() => void manager.toggle(plugin)}
          >
            {plugin.enabled
              ? t("plugins.manager.disable")
              : t("plugins.manager.enable")}
          </Button>
        )}
        <DocsLink href={plugin.docs} variant="icon" className="size-6" />
        <Button
          variant="ghost"
          size="icon-xs"
          disabled={busy || locked}
          title={t("plugins.manager.uninstall")}
          aria-label={t("plugins.manager.uninstall")}
          className="text-muted-foreground hover:text-destructive"
          onClick={() => void manager.uninstall(plugin)}
        >
          <Trash2 className="size-3" />
        </Button>
      </div>
    </Card>
  );
}

export function InstalledRowActions({
  plugin,
  manager,
}: {
  plugin: PluginEntry;
  manager: PluginsManager;
}) {
  const { t } = useTranslation();
  const failed = plugin.status === "failed" || plugin.status === "blocked";
  const busy = manager.busy.has(plugin.id) || manager.busy.has("*");
  const locked = manager.managedByServer;
  const updateLabel =
    plugin.addedCapabilities.length > 0
      ? t("plugins.manager.reviewUpdate")
      : t("plugins.manager.updateTo", { version: plugin.latestVersion });

  return (
    <div className="flex items-center justify-end gap-1" onClick={stop}>
      {plugin.updateAvailable && !plugin.pinnedVersion && (
        <Button
          variant="ghost"
          size="icon-xs"
          title={updateLabel}
          aria-label={updateLabel}
          className="text-accent-brand hover:bg-accent-brand/10 hover:text-accent-brand"
          disabled={busy || locked}
          onClick={() => void manager.requestUpdate(plugin)}
        >
          <Download className="size-3" />
        </Button>
      )}
      {plugin.adoption &&
        (plugin.adoption.active || plugin.adoption.version) && (
          <Button
            variant="outline"
            size="xs"
            disabled={busy || locked}
            title={t("plugins.manager.unmaintained.newMaintainer", {
              developer: plugin.adoption.developer,
            })}
            onClick={() => manager.requestSwitch(plugin)}
          >
            {plugin.adoption.active
              ? t("plugins.manager.unmaintained.switchBack")
              : t("plugins.manager.unmaintained.switch")}
          </Button>
        )}
      {failed ? (
        <Button
          variant="outline"
          size="xs"
          className="gap-1"
          disabled={busy || locked}
          onClick={() => void manager.retry(plugin)}
        >
          <RotateCcw className="size-3" />
          {t("plugins.manager.restart")}
        </Button>
      ) : (
        <Button
          variant="outline"
          size="xs"
          disabled={busy || plugin.managedByServer}
          onClick={() => void manager.toggle(plugin)}
        >
          {plugin.enabled
            ? t("plugins.manager.disable")
            : t("plugins.manager.enable")}
        </Button>
      )}
      <DocsLink href={plugin.docs} variant="icon" className="size-6" />
      <Button
        variant="ghost"
        size="icon-xs"
        disabled={busy || locked}
        title={t("plugins.manager.uninstall")}
        aria-label={t("plugins.manager.uninstall")}
        className="text-muted-foreground hover:text-destructive"
        onClick={() => void manager.uninstall(plugin)}
      >
        <Trash2 className="size-3" />
      </Button>
    </div>
  );
}
