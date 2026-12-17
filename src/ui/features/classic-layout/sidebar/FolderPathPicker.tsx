import { useMemo, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/popover";
import { FolderIconEl } from "@/components/folder-style";
import { useTranslation } from "@/app-api";
import {
  ChevronRightIcon,
  FileDirectoryIcon,
  SearchIcon,
  UnfoldIcon,
  XIcon,
} from "@/components/icons";

import { kit } from "@/components/kit-looks";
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
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`flex items-center gap-1 h-control w-full min-w-0 rounded-none px-2 text-small outline-none ${kit.content} ${kit.lineBox} ${kit.hoverFocusLine} ${kit.focusRing} ${kit.focusLine}`}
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
              if (e.key === "Enter") {
                e.preventDefault();
                if (canCreate) commit(normalizedQuery);
                else if (filtered.length > 0) commit(filtered[0]);
              }
            }}
            placeholder={t("hosts.folderPickerSearch")}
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
              {t("hosts.folderPickerNone")}
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={() => commit(normalizedQuery)}
              className={`flex items-center gap-2 w-full px-2 py-1 text-small text-accent ${kit.hover}`}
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
                className={`flex items-center gap-2 w-full px-2 py-1 text-small hover:text-fg ${kit.hover} ${
                  p === value ? `text-fg ${kit.hoverFill}` : "text-fg"
                }`}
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
