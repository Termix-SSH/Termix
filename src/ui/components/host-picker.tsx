import { Fragment, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useTranslation } from "react-i18next";
import { useHosts } from "@/app-api";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { FileDirectoryIcon, ServerIcon } from "@/components/icons";
import { List, ListGroup, ListRow } from "@/components/list";
import { SearchBox } from "@/components/search-box";
import { folderState, groupHosts } from "@/components/host-groups";

export interface PickerHost {
  id: number;
  name: string;
  ip: string;
  folder: string;
}

export interface HostGroup {
  folder: string;
  hosts: PickerHost[];
}

interface HostPickerProps {
  value: number[];
  onChange: (ids: number[]) => void;
  label: string;
  single?: boolean;
}

/** Above this many rows only the ones in view are drawn. */
const DRAW_ALL_UP_TO = 200;

/**
 * Which of a long list's rows are in view. Every row, a folder bar or a host,
 * is one row high, so the rows left out are an empty box of that many rows.
 */
function useRowWindow(count: number) {
  const box = useRef<HTMLDivElement>(null);
  const [rowPx, setRowPx] = useState(30);
  useLayoutEffect(() => {
    const row = box.current?.querySelector<HTMLElement>("[data-slot=list-row]");
    if (row?.offsetHeight) setRowPx(row.offsetHeight);
  }, []);
  const windowed = count > DRAW_ALL_UP_TO;
  const rows = useVirtualizer({
    count: windowed ? count : 0,
    getScrollElement: () => box.current,
    estimateSize: () => rowPx,
    overscan: 12,
  });
  useLayoutEffect(() => rows.measure(), [rows, rowPx]);
  const items = rows.getVirtualItems();
  const from = windowed ? (items[0]?.index ?? 0) : 0;
  const to = windowed ? (items.at(-1)?.index ?? 0) + 1 : count;
  return { box, rowPx, from, to };
}

function Gap({ rows, rowPx }: { rows: number; rowPx: number }) {
  return rows > 0 ? (
    <div aria-hidden className="shrink-0" style={{ height: rows * rowPx }} />
  ) : null;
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
  const shownIds = useMemo(
    () => groups.flatMap((group) => group.hosts.map((h) => h.id)),
    [groups],
  );
  const searching = search.trim() !== "";
  const isOpen = (group: HostGroup) =>
    !group.folder || searching || !closed.has(group.folder);
  const rowCount = groups.reduce(
    (count, group) =>
      count + (group.folder ? 1 : 0) + (isOpen(group) ? group.hosts.length : 0),
    0,
  );
  const { box, rowPx, from, to } = useRowWindow(rowCount);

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
  const row = (host: PickerHost, nested: boolean) => {
    const checked = picked.has(host.id);
    return (
      <ListRow
        key={host.id}
        selected={checked}
        onSelect={() => toggle(host.id)}
        className={nested ? "ps-6" : undefined}
        checked={single ? undefined : checked}
        icon={single ? <ServerIcon /> : undefined}
        title={host.name || host.ip}
        detail={host.name ? <span className="font-mono">{host.ip}</span> : null}
      />
    );
  };

  /** The hosts of a folder that are in view, the first at `start`. */
  const rowsInView = (list: PickerHost[], start: number, nested: boolean) => {
    const first = Math.min(list.length, Math.max(0, from - start));
    const end = Math.max(first, Math.min(list.length, to - start));
    return (
      <>
        <Gap rows={first} rowPx={rowPx} />
        {list.slice(first, end).map((host) => row(host, nested))}
        <Gap rows={list.length - end} rowPx={rowPx} />
      </>
    );
  };
  let next = 0;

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
        ref={box}
        label={label}
        className="max-h-dialog overflow-y-auto bg-field"
        empty={
          <div className="flex h-row items-center px-2 text-small text-fg-dim">
            {t("features.snippets.picker.noMatches")}
          </div>
        }
      >
        {groups.map((group) => {
          const open = isOpen(group);
          const start = next + (group.folder ? 1 : 0);
          next = start + (open ? group.hosts.length : 0);
          if (!group.folder) {
            return (
              <Fragment key="no-folder">
                {rowsInView(group.hosts, start, false)}
              </Fragment>
            );
          }
          const ids = group.hosts.map((host) => host.id);
          const state = folderState(ids, picked);
          return (
            <ListGroup
              key={`f:${group.folder}`}
              title={group.folder}
              leading={
                !single && (
                  <Checkbox
                    checked={state}
                    aria-label={t("features.snippets.picker.folder", {
                      name: group.folder,
                    })}
                    onCheckedChange={() => setMany(ids, state !== true)}
                  />
                )
              }
              icon={<FileDirectoryIcon />}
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
              {open && rowsInView(group.hosts, start, true)}
            </ListGroup>
          );
        })}
      </List>
    </div>
  );
}
