import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowDownWideNarrow,
  ChevronLeft,
  ChevronRight,
  ListFilter,
  Search,
  TriangleAlert,
  X,
} from "lucide-react";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/select";
import { FakeSwitch } from "@/components/section-card";
import {
  Facts,
  GroupHeading,
  ViewToggle,
  type GridSize,
  type PanelViewMode,
} from "@/components/panel-layout";
import { DataView, type DataColumn } from "@/components/data-view";
import { cn } from "@/lib/utils";
import {
  BetaBadge,
  PluginIconBox,
  SourceBadge,
  UnverifiedBadge,
} from "./plugin-bits";
import { AdoptionLine } from "./adoption-bits";
import {
  categoriesOf,
  kindsOf,
  type PluginEntry,
  type SortKey,
} from "./plugin-model";
import { type PluginsManager } from "./use-plugins-manager";
import {
  type Layout,
  type Facets,
  NO_FACETS,
  applyFacets,
  PAGE_SIZES,
  type PageSize,
} from "./plugin-list-state";

export function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 border-b border-warning/30 bg-warning/5 px-3 py-2">
      <TriangleAlert className="mt-px size-3.5 shrink-0 text-warning" />
      <span className="text-[11px] leading-snug text-muted-foreground">
        {children}
      </span>
    </div>
  );
}

export function SortSelect({
  value,
  onChange,
}: {
  value: SortKey;
  onChange: (next: SortKey) => void;
}) {
  const { t } = useTranslation();
  const keys: SortKey[] = ["popular", "name", "updated", "category"];
  return (
    <Select value={value} onValueChange={(v) => onChange(v as SortKey)}>
      <SelectTrigger
        size="sm"
        className="w-auto gap-1.5 text-xs"
        aria-label={t("plugins.manager.sortLabel", {
          value: t(`plugins.manager.sort.${value}`),
        })}
      >
        <ArrowDownWideNarrow className="size-3.5 text-muted-foreground" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {keys.map((key) => (
          <SelectItem key={key} value={key} className="text-xs">
            {t(`plugins.manager.sort.${key}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function Toolbar({
  query,
  onQuery,
  placeholder,
  children,
}: {
  query: string;
  onQuery: (v: string) => void;
  placeholder: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
      <div className="relative min-w-40 max-w-md flex-1">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder={placeholder}
          className="h-8 pl-8 text-xs"
        />
      </div>
      {children}
    </div>
  );
}

export function Group({
  title,
  count,
  hint,
  children,
}: {
  title: string;
  count: number;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col">
      <GroupHeading
        plain
        title={title}
        count={count}
        className="border-b border-border px-3 py-1.5"
      />
      {hint && (
        <p className="border-b border-border px-3 py-1.5 text-[11px] leading-snug text-muted-foreground">
          {hint}
        </p>
      )}
      {children}
    </section>
  );
}

export function LayoutControls({
  layout,
  onView,
  onColumns,
}: {
  layout: Layout;
  onView: (next: PanelViewMode) => void;
  onColumns: (next: GridSize) => void;
}) {
  return (
    <ViewToggle
      view={layout.view}
      onView={onView}
      columns={layout.columns}
      onColumns={onColumns}
    />
  );
}

export function PluginCollection({
  plugins,
  layout,
  renderCard,
  listColumns,
  onOpen,
}: {
  plugins: PluginEntry[];
  layout: Layout;
  renderCard: (plugin: PluginEntry) => React.ReactNode;
  listColumns: DataColumn<PluginEntry>[];
  onOpen: (id: string) => void;
}) {
  if (layout.view === "list") {
    return (
      <DataView
        items={plugins}
        view="list"
        getKey={(p) => p.id}
        renderCard={renderCard}
        columns={{}}
        listColumns={listColumns}
        onRowClick={(p) => onOpen(p.id)}
        empty={null}
      />
    );
  }
  return (
    <DataView
      items={plugins}
      view="grid"
      getKey={(p) => p.id}
      renderCard={renderCard}
      columns={{}}
      size={layout.columns}
      minCardWidth={400}
      listColumns={listColumns}
      empty={null}
    />
  );
}

export function NameCell({
  plugin,
  muted,
  manager,
}: {
  plugin: PluginEntry;
  muted?: boolean;
  manager: PluginsManager;
}) {
  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        <PluginIconBox name={plugin.icon} size="sm" muted={muted} />
        <span
          className={cn(
            "truncate font-semibold",
            muted && "text-muted-foreground",
          )}
        >
          {plugin.name}
          {plugin.author && (
            <span className="block truncate text-small font-normal text-fg-dim">
              {plugin.author}
            </span>
          )}
        </span>
        {plugin.unverified && <UnverifiedBadge />}
        <SourceBadge
          source={plugin.source}
          registryName={plugin.registryName}
        />
        {plugin.isBeta && <BetaBadge />}
      </div>
      <AdoptionLine plugin={plugin} manager={manager} />
    </>
  );
}

export function DescriptionCell({ plugin }: { plugin: PluginEntry }) {
  return (
    <span className="text-muted-foreground" title={plugin.description}>
      {plugin.description}
    </span>
  );
}

export function FacetGroup<T extends string>({
  title,
  allLabel,
  options,
  value,
  onChange,
}: {
  title: string;
  allLabel: string;
  options: Array<{ value: T; label: string; count: number }>;
  value: T | null;
  onChange: (next: T | null) => void;
}) {
  if (options.length === 0) return null;
  const row = (key: T | null, label: string, count?: number) => {
    const active = value === key;
    return (
      <button
        key={key ?? "__all"}
        type="button"
        aria-pressed={active}
        onClick={() => onChange(key)}
        className={cn(
          "flex w-full items-center gap-2 border-l-2 px-2.5 py-1 text-left text-xs transition-colors",
          active
            ? "border-accent-brand bg-accent-brand/10 text-accent-brand"
            : "border-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground",
          count === 0 && !active && "opacity-50",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count !== undefined && (
          <span className="shrink-0 text-[10px] tabular-nums opacity-70">
            {count}
          </span>
        )}
      </button>
    );
  };
  return (
    <div className="flex flex-col gap-0.5">
      <span className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">
        {title}
      </span>
      {row(null, allLabel)}
      {options.map((o) => row(o.value, o.label, o.count))}
    </div>
  );
}

export function FilterRail({
  rows,
  facets,
  onFacets,
  registries,
  children,
}: {
  /** What the search and toggles leave, before any facet. */
  rows: PluginEntry[];
  facets: Facets;
  onFacets: (next: Facets) => void;
  registries?: Array<{ id: string; name: string }>;
  /** Toggles shown under the groups. */
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const byKind = applyFacets(rows, facets, "kind");
  const kinds = kindsOf(rows).map(({ kind }) => ({
    value: kind,
    label: t(`plugins.manager.kinds.${kind}`),
    count: byKind.filter((p) => p.kinds.includes(kind)).length,
  }));
  const byCategory = applyFacets(rows, facets, "category");
  const categories = categoriesOf(rows).map((c) => ({
    value: c,
    label: c,
    count: byCategory.filter((p) => p.category === c).length,
  }));
  const byRegistry = applyFacets(rows, facets, "registry");
  const registryOptions =
    registries && registries.length > 1
      ? registries.map((r) => ({
          value: r.id,
          label: r.name,
          count: byRegistry.filter((p) => p.registryId === r.id).length,
        }))
      : [];
  return (
    <div className="flex flex-col gap-4 py-3">
      <FacetGroup
        title={t("plugins.manager.filters.type")}
        allLabel={t("plugins.manager.filters.allTypes")}
        options={kinds}
        value={facets.kind}
        onChange={(kind) => onFacets({ ...facets, kind })}
      />
      <FacetGroup
        title={t("plugins.manager.filters.category")}
        allLabel={t("plugins.manager.filters.allCategories")}
        options={categories}
        value={facets.category}
        onChange={(category) => onFacets({ ...facets, category })}
      />
      <FacetGroup
        title={t("plugins.manager.registries.filter")}
        allLabel={t("plugins.manager.registries.allRegistries")}
        options={registryOptions}
        value={facets.registry}
        onChange={(registry) => onFacets({ ...facets, registry })}
      />
      {children && (
        <div className="flex flex-col gap-2.5 border-t border-border px-2.5 pt-3">
          {children}
        </div>
      )}
    </div>
  );
}

export function RailToggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-2" title={hint}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <FakeSwitch checked={checked} onChange={onChange} />
    </label>
  );
}

/** Chips for the picked facets, so it is clear why the list is short. */
export function ActiveFilters({
  facets,
  onFacets,
  registries,
  shown,
}: {
  facets: Facets;
  onFacets: (next: Facets) => void;
  registries?: Array<{ id: string; name: string }>;
  shown: number;
}) {
  const { t } = useTranslation();
  const chips: Array<{ key: keyof Facets; label: string }> = [];
  if (facets.kind) {
    chips.push({
      key: "kind",
      label: t(`plugins.manager.kinds.${facets.kind}`),
    });
  }
  if (facets.category) chips.push({ key: "category", label: facets.category });
  if (facets.registry) {
    chips.push({
      key: "registry",
      label:
        registries?.find((r) => r.id === facets.registry)?.name ??
        facets.registry,
    });
  }
  return (
    <div className="flex min-h-6 flex-wrap items-center gap-1.5 border-b border-border px-3 py-1.5">
      <span className="text-[11px] text-muted-foreground">
        {t("plugins.manager.filters.results", { count: shown })}
      </span>
      {chips.map((chip) => (
        <button
          key={chip.key}
          type="button"
          onClick={() => onFacets({ ...facets, [chip.key]: null })}
          className="flex items-center gap-1 border border-accent-brand/40 bg-accent-brand/10 px-1.5 py-0.5 text-[11px] text-accent-brand hover:bg-accent-brand/20"
          aria-label={t("plugins.manager.filters.remove", {
            name: chip.label,
          })}
        >
          {chip.label}
          <X className="size-3" />
        </button>
      ))}
      {chips.length > 1 && (
        <button
          type="button"
          onClick={() => onFacets(NO_FACETS)}
          className="text-[11px] text-muted-foreground hover:text-foreground"
        >
          {t("plugins.manager.filters.clear")}
        </button>
      )}
    </div>
  );
}

export function Pager({
  page,
  pages,
  total,
  size,
  onPage,
  onSize,
}: {
  page: number;
  pages: number;
  total: number;
  size: PageSize;
  onPage: (next: number) => void;
  onSize: (next: PageSize) => void;
}) {
  const { t } = useTranslation();
  const per = Number(size);
  if (total <= Number(PAGE_SIZES[0])) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2">
      <span className="text-[11px] tabular-nums text-muted-foreground">
        {t("plugins.manager.pager.range", {
          from: (page - 1) * per + 1,
          to: Math.min(page * per, total),
          total,
        })}
      </span>
      <div className="ml-auto flex items-center gap-1.5">
        <Select value={size} onValueChange={(v) => onSize(v as PageSize)}>
          <SelectTrigger
            size="sm"
            className="w-auto text-xs"
            aria-label={t("plugins.manager.pager.perPageLabel")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PAGE_SIZES.map((n) => (
              <SelectItem key={n} value={n} className="text-xs">
                {t("plugins.manager.pager.perPage", { count: Number(n) })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          size="icon-sm"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          title={t("plugins.manager.pager.previous")}
          aria-label={t("plugins.manager.pager.previous")}
        >
          <ChevronLeft className="size-3.5" />
        </Button>
        <span className="px-1 text-[11px] tabular-nums text-muted-foreground">
          {t("plugins.manager.pager.page", { page, pages })}
        </span>
        <Button
          variant="outline"
          size="icon-sm"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
          title={t("plugins.manager.pager.next")}
          aria-label={t("plugins.manager.pager.next")}
        >
          <ChevronRight className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

/**
 * Filters in a rail beside the results. A narrow tab folds the rail behind
 * a Filters button instead.
 */
export function FilteredLayout({
  rail,
  activeCount,
  scrollRef,
  children,
}: {
  rail: React.ReactNode;
  activeCount: number;
  scrollRef?: React.Ref<HTMLDivElement>;
  children: (filtersButton: React.ReactNode) => React.ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const button = (
    <Button
      variant="outline"
      className={cn(
        "gap-1.5 @3xl:hidden",
        activeCount > 0 && "border-accent-brand/40 text-accent-brand",
      )}
      aria-expanded={open}
      onClick={() => setOpen((v) => !v)}
    >
      <ListFilter className="size-3.5" />
      {activeCount > 0
        ? t("plugins.manager.filters.buttonCount", { count: activeCount })
        : t("plugins.manager.filters.button")}
    </Button>
  );
  return (
    <div className="@container flex min-h-0 flex-1">
      <aside className="hidden w-52 shrink-0 overflow-y-auto border-r border-border thin-scrollbar @3xl:block">
        {rail}
      </aside>
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto thin-scrollbar"
      >
        {open && (
          <div className="border-b border-border @3xl:hidden">{rail}</div>
        )}
        {children(button)}
      </div>
    </div>
  );
}

export function CardHead({
  plugin,
  muted,
  facts,
  onOpen,
}: {
  plugin: PluginEntry;
  muted?: boolean;
  facts: React.ReactNode;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group/open flex flex-1 items-start gap-3 p-3 text-left"
    >
      <PluginIconBox name={plugin.icon} muted={muted} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span
          className={cn(
            "truncate text-sm font-semibold transition-colors group-hover/open:text-accent-brand",
            muted && "text-muted-foreground",
          )}
        >
          {plugin.name}
        </span>
        <span className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
          {plugin.description}
        </span>
        <Facts className="text-[10px] text-muted-foreground/70">{facts}</Facts>
      </div>
    </button>
  );
}

export function PluginStatusLabel({ plugin }: { plugin: PluginEntry }) {
  const { t } = useTranslation();
  if (plugin.status === "notRunning")
    return t("plugins.manager.groups.notRunning");
  if (plugin.status === "running" && plugin.pinnedVersion)
    return t("plugins.manager.pinnedTo", { version: plugin.pinnedVersion });
  return t(`plugins.manager.status.${plugin.status ?? "disabled"}`);
}

export function StatusCell({ plugin }: { plugin: PluginEntry }) {
  const running = plugin.status === "running";
  const failed = plugin.status === "failed" || plugin.status === "blocked";
  return (
    <span
      className="flex min-w-0 items-center gap-1.5 text-muted-foreground"
      title={failed ? (plugin.lastError ?? undefined) : undefined}
    >
      {failed ? (
        <TriangleAlert className="size-3 shrink-0 text-destructive" />
      ) : (
        <span
          className={cn(
            "size-1.5 shrink-0",
            running ? "bg-green-500" : "bg-muted-foreground/40",
          )}
        />
      )}
      <span className="truncate">
        <PluginStatusLabel plugin={plugin} />
      </span>
    </span>
  );
}
