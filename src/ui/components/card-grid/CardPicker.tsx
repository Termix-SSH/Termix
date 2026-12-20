import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { SearchBox } from "@/components/search-box";
import { ButtonGroup, IconButton } from "@/components/button";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  PlusIcon,
  XIcon,
} from "@/components/icons";
import { cn } from "@/lib/utils";

export type CardKind =
  "card" | "signal" | "action" | "session" | "resource" | "chart";

export interface CardPickerEntry {
  /** Tile id the grid gets when this entry is added. */
  id: string;
  title: string;
  description?: string;
  /** Group heading, usually the plugin name. */
  group: string;
  kind: CardKind;
  icon?: ReactNode;
  /** Already on the grid; shown checked and not added twice. */
  placed?: boolean;
}

const KINDS: CardKind[] = [
  "card",
  "chart",
  "signal",
  "action",
  "resource",
  "session",
];
const KIND_LABELS: Record<CardKind | "all", string> = {
  all: "tileGrid.kind.all",
  card: "tileGrid.kind.card",
  chart: "tileGrid.kind.chart",
  signal: "tileGrid.kind.signal",
  action: "tileGrid.kind.action",
  resource: "tileGrid.kind.resource",
  session: "tileGrid.kind.session",
};

/**
 * Everything that can go on a grid, in a narrow column beside it while
 * editing. Search, filter by kind and fold groups, so long lists from many
 * plugins stay usable.
 */
const FOLD_ABOVE_GROUPS = 4;

export function CardPicker({
  entries,
  onAdd,
  onClose,
  className,
}: {
  entries: CardPickerEntry[];
  onAdd: (entry: CardPickerEntry) => void;
  onClose?: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<CardKind | null>(null);
  // Groups the user flipped from their default. With many groups they start
  // folded, so the list reads as app names first.
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const foldByDefault =
    new Set(entries.map((entry) => entry.group)).size > FOLD_ABOVE_GROUPS;

  const kinds = useMemo(
    () => KINDS.filter((k) => entries.some((entry) => entry.kind === k)),
    [entries],
  );
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const shown = entries.filter(
      (entry) =>
        (!kind || entry.kind === kind) &&
        (!needle ||
          entry.title.toLowerCase().includes(needle) ||
          entry.group.toLowerCase().includes(needle) ||
          entry.description?.toLowerCase().includes(needle)),
    );
    const map = new Map<string, CardPickerEntry[]>();
    for (const entry of shown) {
      const list = map.get(entry.group) ?? [];
      list.push(entry);
      map.set(entry.group, list);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [entries, query, kind]);
  const searching = query.trim().length > 0;

  const toggle = (group: string) =>
    setFolded((current) => {
      const next = new Set(current);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });

  return (
    <div
      className={cn(
        "flex min-h-0 w-side-list shrink-0 flex-col border-l border-line bg-content",
        className,
      )}
    >
      <div className="flex h-control shrink-0 items-center gap-2 border-b border-line px-3">
        <PlusIcon className="size-3 text-accent" />
        <span className="text-small font-strong text-fg-dim">
          {t("tileGrid.addTiles")}
        </span>
        {onClose && (
          <IconButton
            label={t("tileGrid.closePicker")}
            onClick={onClose}
            className="ml-auto"
          >
            <XIcon />
          </IconButton>
        )}
      </div>
      <div className="flex shrink-0 flex-col gap-2 border-b border-line p-2">
        <SearchBox
          value={query}
          onChange={setQuery}
          placeholder={t("tileGrid.search")}
        />
        {kinds.length > 1 && (
          <ButtonGroup<CardKind | "all">
            label={t("tileGrid.filterKind")}
            className="w-full [&>*]:grow"
            value={kind ?? "all"}
            onChange={(next) => setKind(next === "all" ? null : next)}
            items={(["all", ...kinds] as const).map((k) => ({
              value: k,
              label: t(KIND_LABELS[k]),
            }))}
          />
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto thin-scrollbar">
        {groups.length === 0 && (
          <p className="p-3 text-small text-fg-dim">
            {t("tileGrid.noMatches")}
          </p>
        )}
        {groups.map(([group, list]) => {
          const open =
            searching ||
            (foldByDefault ? folded.has(group) : !folded.has(group));
          return (
            <div key={group} className="border-b border-line last:border-b-0">
              <button
                type="button"
                onClick={() => toggle(group)}
                aria-expanded={open}
                className="flex h-control w-full items-center gap-1 px-2 text-left hover:bg-hover"
              >
                {open ? (
                  <ChevronDownIcon className="size-3 text-fg-dim" />
                ) : (
                  <ChevronRightIcon className="size-3 text-fg-dim" />
                )}
                <span className="min-w-0 flex-1 truncate text-small font-strong text-fg-dim">
                  {group}
                </span>
                <span className="text-small tabular-nums text-fg-dim">
                  {list.length}
                </span>
              </button>
              {open && (
                <ul className="pb-1">
                  {list.map((entry) => (
                    <li key={entry.id}>
                      <button
                        type="button"
                        disabled={entry.placed}
                        onClick={() => onAdd(entry)}
                        title={entry.description}
                        className="flex w-full items-center gap-2 px-3 py-1 text-left text-small hover:bg-hover disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent"
                      >
                        <span className="flex size-4 shrink-0 items-center justify-center text-fg-dim [&_svg]:size-3">
                          {entry.icon}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{entry.title}</span>
                          {entry.description && (
                            <span className="block truncate text-small text-fg-dim">
                              {entry.description}
                            </span>
                          )}
                        </span>
                        {entry.placed ? (
                          <CheckIcon className="size-3 shrink-0 text-accent" />
                        ) : (
                          <PlusIcon className="size-3 shrink-0 text-fg-dim" />
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
