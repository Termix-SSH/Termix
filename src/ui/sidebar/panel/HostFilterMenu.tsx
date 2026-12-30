import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { FilterIcon, XIcon } from "@/components/icons";
import { useSshAuthProviders } from "@/hooks/useSshAuthProviders";
import { pluginName } from "@/lib/plugin-i18n";
import { useHostProtocols } from "@/registry/host-protocols";
import type { usePluginHostSections } from "@/settings/use-plugin-host-sections";
import { filtersActive, type FilterState } from "./host-filters";

export type ToggleFilter = <K extends keyof FilterState>(
  group: K,
  value: FilterState[K][number],
) => void;

const STATUS_FILTERS = [
  ["online", "hosts.filterOnline"],
  ["offline", "hosts.filterOffline"],
  ["pinned", "hosts.filterPinned"],
] as const;

/** One titled group of the filter menu. */
function FilterGroup({
  title,
  options,
  picked,
  onToggle,
}: {
  title: string;
  options: { id: string; label: string }[];
  picked: string[];
  onToggle: (id: string) => void;
}) {
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>{title}</DropdownMenuLabel>
      {options.map(({ id, label }) => (
        <DropdownMenuCheckboxItem
          key={id}
          checked={picked.includes(id)}
          onCheckedChange={() => onToggle(id)}
          onSelect={(event) => event.preventDefault()}
        >
          {label}
        </DropdownMenuCheckboxItem>
      ))}
    </>
  );
}

export function HostFilterMenu({
  filters,
  tags,
  switchPlugins,
  onToggle,
  onClear,
  onSaveAsFolder,
}: {
  filters: FilterState;
  tags: string[];
  /** The features a host can have switched on. */
  switchPlugins: ReturnType<typeof usePluginHostSections>;
  onToggle: ToggleFilter;
  onClear: () => void;
  onSaveAsFolder: () => void;
}) {
  const { t } = useTranslation();
  const protocols = useHostProtocols();
  const authProviders = useSshAuthProviders();
  const active = filtersActive(filters);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={`size-control ${active ? "text-accent" : "text-fg-dim hover:text-fg"}`}
          title={t("hosts.filterHosts")}
        >
          <FilterIcon className="size-icon" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="text-small w-menu">
        <DropdownMenuItem
          disabled={!active}
          onSelect={onClear}
          className="text-link"
        >
          <XIcon />
          {t("hosts.filterClearAll")}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!active} onSelect={onSaveAsFolder}>
          <FilterIcon />
          {t("smartFolders.saveAs")}
        </DropdownMenuItem>
        <FilterGroup
          title={t("hosts.filterStatusGroup")}
          options={STATUS_FILTERS.map(([id, label]) => ({
            id,
            label: t(label),
          }))}
          picked={filters.status}
          onToggle={(id) =>
            onToggle("status", id as FilterState["status"][number])
          }
        />
        <FilterGroup
          title={t("hosts.filterAuthGroup")}
          options={authProviders.providers.map((option) => ({
            id: option.type,
            label: option.editorTitleKey
              ? t(option.editorTitleKey)
              : t(option.labelKey, { defaultValue: option.type }),
          }))}
          picked={filters.authType}
          onToggle={(id) =>
            onToggle("authType", id as FilterState["authType"][number])
          }
        />
        <FilterGroup
          title={t("hosts.filterProtocolGroup")}
          options={[
            { id: "ssh", label: t("hosts.filterProtocolSsh") },
            ...protocols.map((protocol) => ({
              id: protocol.id,
              label: t(protocol.titleKey),
            })),
          ]}
          picked={filters.protocol}
          onToggle={(id) =>
            onToggle("protocol", id as FilterState["protocol"][number])
          }
        />
        <FilterGroup
          title={t("hosts.filterFeaturesGroup")}
          options={switchPlugins.map((plugin) => ({
            id: plugin.id,
            label: pluginName(t, plugin),
          }))}
          picked={filters.features}
          onToggle={(id) => onToggle("features", id)}
        />
        {tags.length > 0 && (
          <FilterGroup
            title={t("hosts.filterTagsGroup")}
            options={tags.map((tag) => ({ id: tag, label: tag }))}
            picked={filters.tags}
            onToggle={(id) => onToggle("tags", id)}
          />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
