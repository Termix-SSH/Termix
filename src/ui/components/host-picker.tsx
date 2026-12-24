import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useHosts } from "@/app-api";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { FileDirectoryIcon, ServerIcon } from "@/components/icons";
import { List, ListGroup, ListRow } from "@/components/list";
import { SearchBox } from "@/components/search-box";

interface PickerHost {
  id: number;
  name: string;
  ip: string;
  folder: string;
}

export interface HostGroup {
  folder: string;
  hosts: PickerHost[];
}

/** Hosts grouped by folder, hosts with no folder first, both by name. */
export function groupHosts(
  hosts: Array<{ id: string; name: string; ip: string; folder?: string }>,
  query: string,
): HostGroup[] {
  const needle = query.trim().toLowerCase();
  const groups = new Map<string, PickerHost[]>();
  for (const host of hosts) {
    const folder = (host.folder ?? "").trim();
    const shown =
      !needle ||
      host.name.toLowerCase().includes(needle) ||
      host.ip.toLowerCase().includes(needle) ||
      folder.toLowerCase().includes(needle);
    if (!shown) continue;
    const list = groups.get(folder) ?? [];
    list.push({ id: Number(host.id), name: host.name, ip: host.ip, folder });
    groups.set(folder, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)))
    .map(([folder, list]) => ({
      folder,
      hosts: list.sort((a, b) =>
        (a.name || a.ip).localeCompare(b.name || b.ip),
      ),
    }));
}

/** What a set of checkboxes shows for a folder of hosts. */
export function folderState(
  ids: number[],
  picked: ReadonlySet<number>,
): boolean | "indeterminate" {
  const count = ids.filter((id) => picked.has(id)).length;
  if (count === 0) return false;
  return count === ids.length ? true : "indeterminate";
}

interface HostPickerProps {
  value: number[];
  onChange: (ids: number[]) => void;
  label: string;
  single?: boolean;
}

/** The host picker over the signed in user's hosts. */
export function HostPicker(props: HostPickerProps) {
  const { hosts } = useHosts();
  return <HostPickerView hosts={hosts} {...props} />;
}

/**
 * Picks hosts to run on: a search, the hosts in their folders with a box
 * each, a box per folder that picks all of it, and how many are picked.
 */
export function HostPickerView({
  hosts,
  value,
  onChange,
  label,
  single = false,
}: HostPickerProps & {
  hosts: Array<{ id: string; name: string; ip: string; folder?: string }>;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const picked = useMemo(() => new Set(value), [value]);
  const groups = useMemo(() => groupHosts(hosts, search), [hosts, search]);
  const shownIds = groups.flatMap((group) => group.hosts.map((h) => h.id));

  if (hosts.length === 0) {
    return (
      <span className="text-small text-fg-dim">
        {t("features.snippets.noHostsAvailable")}
      </span>
    );
  }

  const setMany = (ids: number[], on: boolean) => {
    const next = new Set(picked);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    onChange([...next]);
  };
  const toggle = (id: number) =>
    single ? onChange([id]) : setMany([id], !picked.has(id));
  const searching = search.trim() !== "";

  const row = (host: PickerHost, nested: boolean) => {
    const checked = picked.has(host.id);
    return (
      <ListRow
        key={host.id}
        selected={checked}
        onSelect={() => toggle(host.id)}
        className={nested ? "ps-6" : undefined}
        icon={
          single ? (
            <ServerIcon />
          ) : (
            <Checkbox checked={checked} tabIndex={-1} aria-hidden />
          )
        }
        title={host.name || host.ip}
        detail={host.name ? <span className="font-mono">{host.ip}</span> : null}
      />
    );
  };

  return (
    <div data-slot="host-picker" className="flex min-w-0 flex-col gap-2">
      <SearchBox
        value={search}
        onChange={setSearch}
        placeholder={t("features.snippets.searchHosts")}
      />
      {!single && (
        <div className="flex min-w-0 items-center gap-1">
          <span
            aria-live="polite"
            className="min-w-0 flex-1 truncate text-small text-fg-dim"
          >
            {t("features.snippets.picker.count", {
              count: picked.size,
              total: hosts.length,
            })}
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={
              shownIds.length === 0 || shownIds.every((id) => picked.has(id))
            }
            onClick={() => setMany(shownIds, true)}
          >
            {t(
              searching
                ? "features.snippets.picker.selectShown"
                : "features.snippets.picker.selectAll",
            )}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={picked.size === 0}
            onClick={() => onChange([])}
          >
            {t("features.snippets.clearTargetHosts")}
          </Button>
        </div>
      )}
      <List
        label={label}
        className="max-h-dialog overflow-y-auto bg-field"
        empty={
          <div className="flex h-row items-center px-2 text-small text-fg-dim">
            {t("features.snippets.picker.noMatches")}
          </div>
        }
      >
        {groups.map((group) => {
          if (!group.folder) return group.hosts.map((host) => row(host, false));
          const ids = group.hosts.map((host) => host.id);
          const state = folderState(ids, picked);
          const open = searching || !closed.has(group.folder);
          return (
            <ListGroup
              key={`f:${group.folder}`}
              title={group.folder}
              icon={
                <span className="flex items-center gap-2">
                  {!single && (
                    <Checkbox
                      checked={state}
                      aria-label={t("features.snippets.picker.folder", {
                        name: group.folder,
                      })}
                      onCheckedChange={() => setMany(ids, state !== true)}
                    />
                  )}
                  <FileDirectoryIcon />
                </span>
              }
              count={ids.length}
              open={open}
              onToggle={() =>
                setClosed((prev) => {
                  const next = new Set(prev);
                  if (next.has(group.folder)) next.delete(group.folder);
                  else next.add(group.folder);
                  return next;
                })
              }
            >
              {group.hosts.map((host) => row(host, true))}
            </ListGroup>
          );
        })}
      </List>
    </div>
  );
}
