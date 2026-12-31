import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { DocsLink } from "@/components/docs-link";
import { EmptyState } from "@/components/empty-state";
import { BookIcon, DownloadIcon, PlugIcon } from "@/components/icons";
import { TableLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import { ToolbarSelect } from "@/components/panel-layout";
import type { RowAction } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { Table, type TableColumn } from "@/components/table";
import { useIsCompact } from "@/hooks/use-media-query";
import { useIsMobile } from "@/hooks/use-mobile";
import { CommunityOffLine } from "./adoption-bits";
import { PluginName, RowButton } from "./plugin-list";
import {
  byDownloads,
  categoriesOf,
  formatCount,
  matchesQuery,
  safeExternalUrl,
  type PluginEntry,
} from "./plugin-model";
import type { PluginsManager } from "./use-plugins-manager";

const ALL = "all";
const OLD = "old";

/** The columns of a narrow window; the row menu has the rest. */
const KEEP = new Set(["name", "description", "action"]);

/** Everything the registries list, most downloaded first, by registry. */
export function BrowseSection({
  views,
  tools,
  notices,
  plugins,
  manager,
  onOpen,
}: {
  views: React.ReactNode;
  /** Refresh and docs, at the end of every view's action row. */
  tools: React.ReactNode;
  notices: React.ReactNode;
  plugins: PluginEntry[];
  manager: PluginsManager;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const compact = useIsCompact();
  const [query, setQuery] = useState("");
  const [show, setShow] = useState(ALL);

  const oldGroup = t("plugins.manager.groups.unmaintained");
  const community = t("plugins.manager.registries.communityName");
  // Old official plugins nobody looks after go last, in their own group.
  const groupOf = (plugin: PluginEntry) =>
    plugin.maintained === false
      ? oldGroup
      : plugin.registryId === "community"
        ? community
        : (plugin.registryName ?? "Termix");
  const groupOrder = useMemo(
    () => [
      "Termix",
      community,
      ...manager.registries
        .filter((r) => r.id !== "official" && r.id !== "community")
        .map((r) => r.name),
      oldGroup,
    ],
    [community, oldGroup, manager.registries],
  );

  const filters: Array<{
    value: string;
    label: string;
    match: (plugin: PluginEntry) => boolean;
  }> = [
    {
      value: ALL,
      label: t("plugins.manager.filters.all"),
      match: () => true,
    },
    ...manager.registries
      .filter((r) => r.id !== "official")
      .map((r) => ({
        value: `registry:${r.id}`,
        label: r.id === "community" ? community : r.name,
        match: (p: PluginEntry) => p.registryId === r.id,
      })),
    {
      value: OLD,
      label: oldGroup,
      match: (p) => p.maintained === false,
    },
    ...categoriesOf(plugins).map((category) => ({
      value: `category:${category}`,
      label: category,
      match: (p: PluginEntry) => p.category === category,
    })),
  ];
  const options = filters
    .map((filter) => ({
      ...filter,
      count: plugins.filter(filter.match).length,
    }))
    .filter((filter) => filter.value === ALL || filter.count > 0);
  const current = options.find((filter) => filter.value === show) ?? options[0];
  const rows = byDownloads(
    plugins.filter((p) => current.match(p) && matchesQuery(p, query)),
  );

  const busy = (plugin: PluginEntry) =>
    manager.busy.has(plugin.id) || manager.busy.has("*");
  const canInstall = (plugin: PluginEntry) =>
    !plugin.installed && !plugin.unsupported;
  const installOff = (plugin: PluginEntry) =>
    busy(plugin) || manager.managedByServer || !plugin.latestVersion;
  const canSwitch = (plugin: PluginEntry) =>
    !!plugin.adoption &&
    (plugin.adoption.active || plugin.adoption.version !== null);
  const switchLabel = (plugin: PluginEntry) =>
    plugin.adoption?.active
      ? t("plugins.manager.unmaintained.switchBack")
      : t("plugins.manager.unmaintained.switch");
  const state = (plugin: PluginEntry) =>
    plugin.installed
      ? t("plugins.manager.installedBadge")
      : plugin.unsupported
        ? plugin.needsTermix
          ? t("plugins.manager.needsTermix", { range: plugin.needsTermix })
          : t("plugins.manager.unsupported")
        : "";
  const about = (plugin: PluginEntry) =>
    plugin.adoption
      ? t("plugins.manager.unmaintained.newMaintainer", {
          developer: plugin.adoption.developer,
        })
      : plugin.description;

  const actionsFor = (plugin: PluginEntry): RowAction[] => {
    const actions: RowAction[] = [];
    if (canInstall(plugin))
      actions.push({
        id: "install",
        label: t("plugins.manager.install"),
        icon: <DownloadIcon />,
        disabled: installOff(plugin),
        onSelect: () => manager.requestInstall(plugin),
      });
    const docs = safeExternalUrl(plugin.docs);
    if (docs)
      actions.push({
        id: "docs",
        label: t("plugins.manager.documentation"),
        icon: <BookIcon />,
        onSelect: () => window.open(docs, "_blank", "noopener,noreferrer"),
      });
    return actions;
  };

  const columns: TableColumn<PluginEntry>[] = [
    {
      id: "name",
      header: t("plugins.manager.table.name"),
      width: compact ? 160 : 190,
      sortValue: (p) => p.name.toLocaleLowerCase(),
      title: (p) => p.name,
      cell: (p) => (
        <PluginName
          plugin={p}
          muted={p.unsupported}
          details={[state(p), about(p)].filter(Boolean).join(" | ")}
        />
      ),
    },
    {
      id: "description",
      header: t("plugins.manager.table.description"),
      fill: true,
      minWidth: 140,
      dim: true,
      title: (p) => p.description,
      cell: about,
    },
    {
      id: "author",
      header: t("plugins.manager.table.author"),
      width: 116,
      dim: true,
      sortValue: (p) => p.author,
      cell: (p) => p.author || "-",
    },
    {
      id: "downloads",
      header: t("plugins.manager.table.downloads"),
      width: 96,
      align: "end",
      dim: true,
      sortValue: (p) => p.downloads,
      title: () => t("plugins.manager.count.downloadsHint"),
      cell: (p) => (p.downloads ? formatCount(p.downloads) : "-"),
    },
    {
      id: "action",
      header: "",
      width: 172,
      align: "end",
      title: (p) =>
        p.unsupported && !p.installed
          ? t(
              p.needsTermix
                ? "plugins.manager.unsupportedHint"
                : "plugins.manager.outdatedHint",
            )
          : undefined,
      cell: (p) =>
        canSwitch(p) ? (
          <RowButton
            disabled={busy(p) || manager.managedByServer}
            onClick={() => manager.requestSwitch(p)}
          >
            {switchLabel(p)}
          </RowButton>
        ) : canInstall(p) ? (
          <RowButton
            disabled={installOff(p)}
            onClick={() => manager.requestInstall(p)}
          >
            {t("plugins.manager.install")}
          </RowButton>
        ) : (
          <span className="text-small text-fg-dim">{state(p)}</span>
        ),
    },
  ];

  return (
    <TableLayout
      actions={
        <>
          {views}
          <ToolbarSelect
            value={current.value}
            onChange={setShow}
            label={t("plugins.manager.filters.button")}
            options={options.map((filter) => ({
              value: filter.value,
              label: `${filter.label} (${filter.count})`,
            }))}
          />
        </>
      }
      end={
        <>
          {(mobile || !compact) && (
            <DocsLink core="communityRegistry">
              {t("plugins.manager.communitySubmit")}
            </DocsLink>
          )}
          <SearchBox value={query} onChange={setQuery} />
          {tools}
        </>
      }
    >
      {notices}
      <CommunityOffLine manager={manager} />
      <Table
        columns={
          mobile
            ? columns.slice(0, 1)
            : compact
              ? columns.filter((column) => KEEP.has(column.id))
              : columns
        }
        rows={rows}
        rowKey={(p) => p.id}
        label={t("plugins.manager.tabs.browse")}
        tall={mobile}
        openOnClick
        onRowOpen={(p) => onOpen(p.id)}
        rowActions={actionsFor}
        groupBy={groupOf}
        groupOrder={groupOrder}
        groupHint={(group) =>
          group === oldGroup
            ? t("plugins.manager.unmaintained.explain")
            : undefined
        }
        state={
          manager.loading ? (
            <LoadingState />
          ) : (
            <EmptyState
              icon={PlugIcon}
              title={
                plugins.length === 0
                  ? t("plugins.manager.nothingHere")
                  : t("plugins.manager.nothingMatches")
              }
            />
          )
        }
      />
    </TableLayout>
  );
}
