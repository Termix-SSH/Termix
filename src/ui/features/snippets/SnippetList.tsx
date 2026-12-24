import { useState } from "react";
import { useTranslation } from "@/app-api";
import { CodeSquareIcon, NoteIcon } from "@/components/icons";
import { List, ListBadge, ListGroup, ListRow } from "@/components/list";
import { RowMenuButton, type RowAction } from "@/components/row-actions";
import { FolderIcon } from "./folder-icons";
import type { Snippet, SnippetFolder } from "./types";
import { snippetsIn } from "./use-snippet-library";

export function matchesSnippet(snippet: Snippet, query: string): boolean {
  return (
    snippet.name.toLowerCase().includes(query) ||
    (snippet.description ?? "").toLowerCase().includes(query) ||
    snippet.content.toLowerCase().includes(query) ||
    (snippet.folder ?? "").toLowerCase().includes(query)
  );
}

/**
 * Snippets and their folders on the shared list rows, the same on the
 * Snippets page and beside a terminal. Rows can be dragged onto a folder or
 * before another snippet.
 */
export function SnippetList({
  snippets,
  folders,
  folderNames,
  query,
  openFolders,
  onToggleFolder,
  selectedId,
  onSelect,
  onOpen,
  actionsFor,
  folderActions,
  showCommands,
  canDrag,
  onPlace,
  empty,
  hideEmpty,
}: {
  snippets: Snippet[];
  folders: SnippetFolder[];
  folderNames: string[];
  /** Lower case search text; folders with a match open by themselves. */
  query: string;
  openFolders: ReadonlySet<string>;
  onToggleFolder: (name: string) => void;
  selectedId?: number | null;
  onSelect: (snippet: Snippet) => void;
  /** Double click or Enter. */
  onOpen?: (snippet: Snippet) => void;
  actionsFor: (snippet: Snippet) => RowAction[];
  folderActions?: (name: string) => RowAction[];
  /** Show the first line of the command at the right of each row. */
  showCommands?: boolean;
  canDrag?: (snippet: Snippet) => boolean;
  onPlace?: (
    snippet: Snippet,
    folder: string | null,
    beforeId: number | null,
  ) => void;
  empty: React.ReactNode;
  /** Leave out folders with no snippets, for the tight side list. */
  hideEmpty?: boolean;
}) {
  const { t } = useTranslation();
  const [dragId, setDragId] = useState<number | null>(null);
  const visible = query
    ? snippets.filter((snippet) => matchesSnippet(snippet, query))
    : snippets;
  const dragged = snippets.find((snippet) => snippet.id === dragId) ?? null;

  const row = (snippet: Snippet, nested = false) => {
    const draggable = !!onPlace && (canDrag?.(snippet) ?? true);
    return (
      <ListRow
        key={snippet.id}
        className={nested ? "ps-6" : undefined}
        icon={snippet.isNote ? <NoteIcon /> : <CodeSquareIcon />}
        title={snippet.name}
        detail={
          showCommands ? (
            <span className="font-mono">{snippet.content.split("\n")[0]}</span>
          ) : undefined
        }
        badges={
          snippet.isShared ? (
            <ListBadge>{t("sharedBadge")}</ListBadge>
          ) : undefined
        }
        selected={selectedId === snippet.id}
        onSelect={() => onSelect(snippet)}
        onOpen={onOpen ? () => onOpen(snippet) : undefined}
        menu={actionsFor(snippet)}
        draggable={draggable || undefined}
        onDragStart={
          draggable
            ? (event) => {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", String(snippet.id));
                setDragId(snippet.id);
              }
            : undefined
        }
        onDragEnd={() => setDragId(null)}
        onDragOver={(event) => {
          if (dragged && dragged.id !== snippet.id) event.preventDefault();
        }}
        onDrop={(event) => {
          if (!dragged || dragged.id === snippet.id) return;
          event.preventDefault();
          onPlace?.(dragged, snippet.folder ?? null, snippet.id);
          setDragId(null);
        }}
      />
    );
  };

  const groups = folderNames
    .map((name) => ({ name, items: snippetsIn(visible, name) }))
    .filter((group) => !(query || hideEmpty) || group.items.length > 0);
  const root = snippetsIn(visible, null);

  return (
    <List fill label={t("nav.snippets")} empty={empty}>
      {root.map((snippet) => row(snippet))}
      {groups.map((group) => {
        const meta = folders.find((folder) => folder.name === group.name);
        const actions = folderActions?.(group.name) ?? [];
        return (
          <ListGroup
            key={group.name}
            title={group.name}
            icon={
              <FolderIcon
                icon={meta?.icon}
                style={meta?.color ? { color: meta.color } : undefined}
              />
            }
            count={group.items.length}
            open={!!query || openFolders.has(group.name)}
            onToggle={() => onToggleFolder(group.name)}
            actions={
              actions.length > 0 ? (
                <RowMenuButton actions={actions} />
              ) : undefined
            }
            dropActive={!!dragged && dragged.folder !== group.name}
            onDropItem={() => {
              if (dragged) onPlace?.(dragged, group.name, null);
              setDragId(null);
            }}
          >
            {group.items.map((snippet) => row(snippet, true))}
          </ListGroup>
        );
      })}
    </List>
  );
}
