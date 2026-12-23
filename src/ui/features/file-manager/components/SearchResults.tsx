import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { List, ListRow } from "@/components/list";
import { ActionRow } from "@/components/pane";
import { Spinner } from "@/components/spinner";
import {
  FileDirectoryIcon,
  FileIcon,
  LinkIcon,
  XIcon,
} from "@/components/icons";
import type { TaskEvent } from "../api/tasks-api";
import type { SearchRun } from "../hooks/useFileSearch";

const ICONS = {
  directory: FileDirectoryIcon,
  link: LinkIcon,
} as const;

/** The path as seen from the folder that was searched. */
export function relativeTo(root: string, path: string): string {
  const base = root.endsWith("/") ? root : `${root}/`;
  return path.startsWith(base) ? path.slice(base.length) : path;
}

function parentOf(path: string): string {
  const at = path.lastIndexOf("/");
  return at > 0 ? path.slice(0, at) : "/";
}

export default function SearchResults({
  run,
  onStop,
  onClose,
  onOpen,
  onShowFolder,
}: {
  run: SearchRun;
  onStop: () => void;
  onClose: () => void;
  onOpen: (result: TaskEvent) => void;
  onShowFolder: (folder: string) => void;
}) {
  const { t } = useTranslation();
  const running = run.status === "running";
  const count = run.results.length;
  const notes = [
    run.status === "stopped" && t("fileManager.wideSearch.stopped"),
    run.truncated && t("fileManager.wideSearch.truncated"),
    run.skipped && t("fileManager.wideSearch.skipped"),
  ].filter(Boolean);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ActionRow
        end={
          <>
            {running && (
              <Button size="sm" onClick={onStop}>
                {t("fileManager.wideSearch.stop")}
              </Button>
            )}
            <Button
              size="icon"
              variant="ghost"
              aria-label={t("fileManager.wideSearch.close")}
              title={t("fileManager.wideSearch.close")}
              onClick={onClose}
            >
              <XIcon />
            </Button>
          </>
        }
      >
        {running && <Spinner decorative />}
        <span className="min-w-0 truncate text-small" role="status">
          {running
            ? t("fileManager.wideSearch.searching", { count })
            : t("fileManager.wideSearch.found", { count })}
          {notes.length > 0 && (
            <span className="text-fg-dim"> | {notes.join(" | ")}</span>
          )}
        </span>
      </ActionRow>
      {run.status === "error" && (
        <p className="p-3 text-small text-error" role="alert">
          {t(`fileManager.wideSearch.error.${run.error ?? "failed"}`, {
            defaultValue: t("fileManager.wideSearch.error.failed"),
          })}
        </p>
      )}
      <List
        fill
        label={t("fileManager.wideSearch.results")}
        empty={
          run.status === "done" || run.status === "stopped" ? (
            <p className="p-3 text-small text-fg-dim">
              {t("fileManager.wideSearch.nothing", { query: run.query })}
            </p>
          ) : null
        }
      >
        {run.results.map((result, index) => {
          const path = result.path ?? "";
          const match = result.kind === "match";
          const Icon = ICONS[result.kind as keyof typeof ICONS] ?? FileIcon;
          const shown = relativeTo(run.root, path);
          return (
            <ListRow
              key={`${index}:${path}`}
              icon={<Icon className="size-icon shrink-0 text-fg-dim" />}
              title={match ? `${shown}:${result.line}` : shown}
              detail={
                match ? (
                  <span className="font-mono">{result.text}</span>
                ) : undefined
              }
              onSelect={() => onOpen(result)}
              menu={[
                {
                  id: "folder",
                  label: t("fileManager.wideSearch.showInFolder"),
                  icon: <FileDirectoryIcon />,
                  onSelect: () => onShowFolder(parentOf(path)),
                },
              ]}
            />
          );
        })}
      </List>
    </div>
  );
}
