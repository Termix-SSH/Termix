import { useMemo, useState } from "react";
import { menuButtonClass } from "@/components/menu-styles";
import { cn } from "@/lib/utils";
import { FolderIconEl } from "@/components/folder-style";
import { useTranslation } from "react-i18next";
import { ChevronRightIcon, FileDirectoryIcon } from "@/components/icons";
import { normalizePath, splitPath } from "@/hosts/folder-path";
import { SearchPicker } from "./SearchPicker";

function FolderLine({
  path,
  look,
}: {
  path: string;
  look?: { color?: string; icon?: string };
}) {
  return (
    <>
      <FolderIconEl
        icon={look?.icon ?? "folder"}
        className="size-icon shrink-0"
        style={{ color: look?.color }}
      />
      <span className="flex items-center min-w-0 truncate">
        {splitPath(path).map((part, i) => (
          <span key={i} className="flex items-center min-w-0">
            {i > 0 && (
              <ChevronRightIcon className="size-3 shrink-0 text-fg-dim" />
            )}
            <span className="truncate">{part}</span>
          </span>
        ))}
      </span>
    </>
  );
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
  const [search, setSearch] = useState("");

  const allPaths = useMemo(
    () =>
      [...new Set(folderPaths.filter(Boolean))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [folderPaths],
  );

  const query = search.trim().toLowerCase();
  const typedPath = normalizePath(search.trim());
  const typedLower = typedPath.toLowerCase();
  const filtered = query
    ? allPaths.filter((path) => {
        const lower = path.toLowerCase();
        return lower.includes(query) || lower.includes(typedLower);
      })
    : allPaths;
  const canCreate =
    typedPath.length > 0 &&
    !allPaths.some((path) => path.toLowerCase() === typedLower);

  return (
    <SearchPicker
      value={value}
      shown={value && <FolderLine path={value} look={folderMeta?.get(value)} />}
      placeholder={t("hosts.folderPickerPlaceholder")}
      noneLabel={t("hosts.folderPickerNone")}
      searchLabel={t("hosts.folderPickerSearch")}
      emptyLabel={t("hosts.folderPickerEmpty")}
      search={search}
      onSearch={setSearch}
      onEnter={() => (canCreate ? typedPath : (filtered[0] ?? null))}
      onPick={(path) => onChange(normalizePath(path))}
    >
      {(pick) =>
        canCreate || filtered.length > 0 ? (
          <>
            {canCreate && (
              <button
                type="button"
                onClick={() => pick(typedPath)}
                className={cn(menuButtonClass, "text-link")}
              >
                <FileDirectoryIcon className="size-icon shrink-0" />
                <span className="truncate">
                  {t("hosts.folderPickerCreate", { path: typedPath })}
                </span>
              </button>
            )}
            {filtered.map((path) => (
              <button
                key={path}
                type="button"
                onClick={() => pick(path)}
                data-selected={path === value || undefined}
                className={menuButtonClass}
              >
                <FolderLine path={path} look={folderMeta?.get(path)} />
              </button>
            ))}
          </>
        ) : null
      }
    </SearchPicker>
  );
}
