import { useMemo, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/popover";
import { type Host } from "@/types/ui-types";
import { useTranslation } from "@/app-api";
import { SearchIcon, ServerIcon, UnfoldIcon, XIcon } from "@/components/icons";

import { kit } from "@/components/kit-looks";
/**
 * Walks parentHostId to collect every descendant id of `hostId`, so a host
 * can never be assigned under its own descendant (which would form a cycle).
 * Mirrors the ancestor-walk cycle guard used server-side and in buildHostTree.
 */
export function collectDescendantIds(
  hostId: string,
  hosts: Host[],
): Set<string> {
  const childrenByParent = new Map<string, string[]>();
  for (const h of hosts) {
    if (!h.parentHostId) continue;
    const list = childrenByParent.get(h.parentHostId) ?? [];
    list.push(h.id);
    childrenByParent.set(h.parentHostId, list);
  }

  const out = new Set<string>();
  const stack = [...(childrenByParent.get(hostId) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    stack.push(...(childrenByParent.get(id) ?? []));
  }
  return out;
}

export function HostParentPicker({
  value,
  onChange,
  hosts,
  excludeHostId,
}: {
  value: string;
  onChange: (hostId: string) => void;
  hosts: Host[];
  /** The host being edited, if any -- excluded from the list along with its descendants. */
  excludeHostId?: string | null;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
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

  function commit(hostId: string) {
    onChange(hostId);
    setSearch("");
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`flex items-center gap-1 h-control w-full min-w-0 rounded-none px-2 text-small outline-none ${kit.content} ${kit.lineBox} ${kit.hoverFocusLine} ${kit.focusRing} ${kit.focusLine}`}
        >
          {selected ? (
            <span className="flex items-center gap-1 min-w-0 flex-1">
              <ServerIcon className="size-icon shrink-0 text-fg-dim" />
              <span className="truncate">{selected.name || selected.ip}</span>
            </span>
          ) : (
            <span className="flex-1 text-left text-fg-dim">
              {t("hosts.parentHostPickerPlaceholder")}
            </span>
          )}
          {value && (
            <span
              role="button"
              tabIndex={0}
              aria-label={t("manage.clearChoice")}
              title={t("manage.clearChoice")}
              onClick={(e) => {
                e.stopPropagation();
                onChange("");
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                e.stopPropagation();
                onChange("");
              }}
              className="shrink-0 text-fg-dim hover:text-fg"
            >
              <XIcon className="size-3" />
            </span>
          )}
          <UnfoldIcon className="size-3 shrink-0 text-fg-dim" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={4}
        collisionPadding={8}
        className={`w-max min-w-(--radix-popover-trigger-width) max-w-form-width max-h-(--radix-popover-content-available-height) p-0 rounded-none flex flex-col overflow-hidden ${kit.floatShadow}`}
      >
        <div
          className={`flex items-center gap-2 px-2 h-control shrink-0 ${kit.lineBottom}`}
        >
          <SearchIcon className="size-3 shrink-0 text-fg-dim" />
          <input
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && filtered.length > 0) {
                e.preventDefault();
                commit(filtered[0].id);
              }
            }}
            placeholder={t("hosts.parentHostPickerSearch")}
            className="flex-1 text-small bg-transparent outline-none placeholder:text-fg-dim text-fg min-w-0"
          />
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto py-1">
          {value && (
            <button
              type="button"
              onClick={() => commit("")}
              className={`flex items-center gap-2 w-full px-2 py-1 text-small text-fg-dim hover:text-fg ${kit.hover}`}
            >
              <XIcon className="size-icon shrink-0" />
              {t("hosts.parentHostPickerNone")}
            </button>
          )}
          {filtered.map((h) => (
            <button
              key={h.id}
              type="button"
              onClick={() => commit(h.id)}
              className={`flex items-center gap-2 w-full px-2 py-1 text-small hover:text-fg ${kit.hover} ${
                h.id === value ? `text-fg ${kit.hoverFill}` : "text-fg"
              }`}
            >
              <ServerIcon className="size-icon shrink-0 text-fg-dim" />
              <span className="truncate flex-1 min-w-0">{h.name || h.ip}</span>
              <span className="text-small text-fg-dim truncate shrink-0">
                {h.ip}
              </span>
            </button>
          ))}
          {filtered.length === 0 && (
            <div className="py-4 text-center text-small text-fg-dim">
              {t("hosts.parentHostPickerEmpty")}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
