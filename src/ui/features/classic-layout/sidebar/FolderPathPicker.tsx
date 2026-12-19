import { useMemo, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/popover";
import { SearchBox } from "@/components/search-box";
import { menuItemClass } from "@/components/menu-styles";
import { cn } from "@/lib/utils";
import { fieldClass, fieldHeightClass } from "@/components/control-styles";
import { FolderIconEl } from "@/components/folder-style";
import { useTranslation } from "@/app-api";
import {
  ChevronRightIcon,
  FileDirectoryIcon,
  UnfoldIcon,
  XIcon,
} from "@/components/icons";

const SEP = " / ";

export function splitPath(path: string): string[] {
  return path
    .split(/\s*\/\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function normalizePath(path: string): string {
  return splitPath(path).join(SEP);
}

export function FolderPathPicker({
  value,
  onChange,
  folderPaths,
  folderMeta,
}: {
  value: string;
  onChange: (path: string) => void;
  folderPaths: string[];
  folderMeta?: Map<string, { color?: string; icon?: string }>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const allPaths = useMemo(
    () =>
      [...new Set(folderPaths.filter(Boolean))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [folderPaths],
  );

  const query = search.trim();
  const normalizedQuery = normalizePath(query);
  const normalizedQueryLower = normalizedQuery.toLowerCase();
  const filtered = query
    ? allPaths.filter((p) => {
        const lower = p.toLowerCase();
        return (
          lower.includes(query.toLowerCase()) ||
          lower.includes(normalizedQueryLower)
        );
      })
    : allPaths;

  const canCreate =
    normalizedQuery.length > 0 &&
    !allPaths.some((p) => p.toLowerCase() === normalizedQuery.toLowerCase());

  function commit(path: string) {
    onChange(normalizePath(path));
    setSearch("");
    setOpen(false);
  }

  const segments = value ? splitPath(value) : [];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="relative min-w-0">
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              fieldClass,
              fieldHeightClass,
              "flex items-center gap-1",
            )}
          >
            {segments.length > 0 ? (
              <span className="flex items-center gap-1 min-w-0 flex-1">
                <FolderIconEl
                  icon={folderMeta?.get(value)?.icon ?? "folder"}
                  className="size-icon shrink-0"
                  style={{ color: folderMeta?.get(value)?.color }}
                />
                <span className="flex items-center min-w-0 truncate">
                  {segments.map((seg, i) => (
                    <span key={i} className="flex items-center min-w-0">
                      {i > 0 && (
                        <ChevronRightIcon className="size-3 shrink-0 text-fg-dim" />
                      )}
                      <span className="truncate">{seg}</span>
                    </span>
                  ))}
                </span>
              </span>
            ) : (
              <span className="flex-1 text-left text-fg-dim">
                {t("hosts.folderPickerPlaceholder")}
              </span>
            )}
            {value && <span className="size-3 shrink-0" />}
            <UnfoldIcon className="size-3 shrink-0 text-fg-dim" />
          </button>
        </PopoverTrigger>
        {/* Beside the picker, not in it: a button may not hold another one. */}
        {value && (
          <button
            type="button"
            aria-label={t("manage.clearChoice")}
            title={t("manage.clearChoice")}
            onClick={() => onChange("")}
            className="absolute right-6 top-1/2 -translate-y-1/2 text-fg-dim hover:text-fg"
          >
            <XIcon className="size-3" />
          </button>
        )}
      </div>
      <PopoverContent
        align="start"
        sideOffset={4}
        collisionPadding={8}
        className="menu-box flex w-max min-w-(--radix-popover-trigger-width) max-w-form-width max-h-(--radix-popover-content-available-height) flex-col overflow-hidden p-0"
      >
        <div className="shrink-0 p-1 line-b">
          <SearchBox
            autoFocus
            value={search}
            onChange={setSearch}
            onEnter={() => {
              if (canCreate) commit(normalizedQuery);
              else if (filtered.length > 0) commit(filtered[0]);
            }}
            placeholder={t("hosts.folderPickerSearch")}
          />
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto p-1">
          {value && (
            <button
              type="button"
              onClick={() => commit("")}
              className={cn(
                menuItemClass,
                "w-full text-left text-fg-dim hover:bg-hover",
              )}
            >
              <XIcon className="size-icon shrink-0" />
              {t("hosts.folderPickerNone")}
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={() => commit(normalizedQuery)}
              className={cn(
                menuItemClass,
                "w-full text-left text-link hover:bg-hover",
              )}
            >
              <FileDirectoryIcon className="size-icon shrink-0" />
              <span className="truncate">
                {t("hosts.folderPickerCreate", { path: normalizedQuery })}
              </span>
            </button>
          )}
          {filtered.map((p) => {
            const meta = folderMeta?.get(p);
            const parts = splitPath(p);
            return (
              <button
                key={p}
                type="button"
                onClick={() => commit(p)}
                className={cn(
                  menuItemClass,
                  "w-full text-left hover:bg-hover",
                  p === value &&
                    "bg-selected text-selected-fg hover:bg-selected",
                )}
              >
                <FolderIconEl
                  icon={meta?.icon ?? "folder"}
                  className="size-icon shrink-0"
                  style={{ color: meta?.color }}
                />
                <span className="flex items-center min-w-0 truncate">
                  {parts.map((seg, i) => (
                    <span key={i} className="flex items-center min-w-0">
                      {i > 0 && (
                        <ChevronRightIcon className="size-3 shrink-0 text-fg-dim" />
                      )}
                      <span className="truncate">{seg}</span>
                    </span>
                  ))}
                </span>
              </button>
            );
          })}
          {filtered.length === 0 && !canCreate && (
            <div className="py-4 text-center text-small text-fg-dim">
              {t("hosts.folderPickerEmpty")}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
