import { useMemo, useState } from "react";
import { useHosts, useTranslation } from "@/app-api";
import { Checkbox } from "@/components/checkbox";
import { ListRow } from "@/components/list-row";
import { Pane } from "@/components/pane";
import { SearchBox } from "@/components/search-box";

/** Hosts with a box each and a search above, for picking where to run. */
export function HostChecklist({
  value,
  onChange,
  label,
}: {
  value: number[];
  onChange: (ids: number[]) => void;
  label: string;
}) {
  const { t } = useTranslation();
  const { hosts } = useHosts();
  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const visible = useMemo(
    () =>
      hosts
        .filter(
          (host) =>
            !needle ||
            host.name.toLowerCase().includes(needle) ||
            host.ip.toLowerCase().includes(needle),
        )
        .sort((a, b) => a.name.localeCompare(b.name)),
    [hosts, needle],
  );

  if (hosts.length === 0) {
    return (
      <span className="text-small text-fg-dim">{t("noHostsAvailable")}</span>
    );
  }

  const toggle = (id: number) =>
    onChange(
      value.includes(id) ? value.filter((h) => h !== id) : [...value, id],
    );

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <SearchBox
        value={search}
        onChange={setSearch}
        placeholder={t("searchHosts")}
      />
      <Pane
        edge="none"
        role="listbox"
        aria-multiselectable
        aria-label={label}
        className="flex max-h-list flex-col overflow-y-auto"
      >
        {visible.map((host) => {
          const id = Number(host.id);
          const checked = value.includes(id);
          return (
            <ListRow
              key={host.id}
              selected={checked}
              onSelect={() => toggle(id)}
              icon={<Checkbox checked={checked} tabIndex={-1} aria-hidden />}
              title={host.name || host.ip}
              detail={<span className="font-mono">{host.ip}</span>}
            />
          );
        })}
      </Pane>
    </div>
  );
}
