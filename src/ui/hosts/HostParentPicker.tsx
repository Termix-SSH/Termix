import { useMemo, useState } from "react";
import { menuButtonClass } from "@/components/menu-styles";
import { type Host } from "@/types/ui-types";
import { useTranslation } from "react-i18next";
import { ServerIcon } from "@/components/icons";
import { collectDescendantIds } from "@/hosts/descendant-ids";
import { SearchPicker } from "./SearchPicker";

export function HostParentPicker({
  value,
  onChange,
  hosts,
  excludeHostId,
  emptyLabel,
}: {
  value: string;
  onChange: (hostId: string) => void;
  hosts: Host[];
  /** The host being edited, if any -- excluded from the list along with its descendants. */
  excludeHostId?: string | null;
  /** Shown while nothing is picked, for a field that is not about a parent. */
  emptyLabel?: string;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");

  const excludedIds = useMemo(() => {
    if (!excludeHostId) return new Set<string>();
    const descendants = collectDescendantIds(excludeHostId, hosts);
    descendants.add(excludeHostId);
    return descendants;
  }, [excludeHostId, hosts]);

  const candidates = useMemo(
    () =>
      hosts
        .filter((h) => !excludedIds.has(h.id))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [hosts, excludedIds],
  );

  const query = search.trim().toLowerCase();
  const filtered = query
    ? candidates.filter(
        (h) =>
          h.name.toLowerCase().includes(query) ||
          h.ip.toLowerCase().includes(query),
      )
    : candidates;

  const selected = value ? hosts.find((h) => h.id === value) : undefined;

  return (
    <SearchPicker
      value={value}
      shown={
        selected && (
          <>
            <ServerIcon className="size-icon shrink-0 text-fg-dim" />
            <span className="truncate">{selected.name || selected.ip}</span>
          </>
        )
      }
      placeholder={emptyLabel ?? t("hosts.parentHostPickerPlaceholder")}
      noneLabel={emptyLabel ?? t("hosts.parentHostPickerNone")}
      searchLabel={t("hosts.parentHostPickerSearch")}
      emptyLabel={t("hosts.parentHostPickerEmpty")}
      search={search}
      onSearch={setSearch}
      onEnter={() => filtered[0]?.id ?? null}
      onPick={onChange}
    >
      {(pick) =>
        filtered.length > 0
          ? filtered.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => pick(h.id)}
                data-selected={h.id === value || undefined}
                className={menuButtonClass}
              >
                <ServerIcon className="size-icon shrink-0 text-fg-dim" />
                <span className="truncate flex-1 min-w-0">
                  {h.name || h.ip}
                </span>
                <span className="text-small text-fg-dim truncate shrink-0">
                  {h.ip}
                </span>
              </button>
            ))
          : null
      }
    </SearchPicker>
  );
}
