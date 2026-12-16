import { useMemo, useState } from "react";
import {
  invokeAction,
  usePermission,
  useSettings,
  useTranslation,
  type CompanionDefaults,
  type CompanionProps,
} from "@/app-api";
import { Button, IconButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import {
  CodeSquareIcon,
  CopyIcon,
  NoteIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  TerminalIcon,
  TrashIcon,
} from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane } from "@/components/pane";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/popover";
import type { RowAction } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { TreeList, type TreeNode } from "@/components/tree-list";
import type { SnippetHostContext } from "../../../types/snippets/variables.js";
import { FolderIcon } from "./folder-icons";
import { readSnippetSettings } from "./settings";
import { SnippetEditor } from "./SnippetEditor";
import {
  TargetTerminals,
  toRunTargets,
  useOpenTerminals,
  type OpenTerminal,
} from "./TargetTerminals";
import type { Snippet } from "./types";
import { snippetsIn, useSnippetLibrary } from "./use-snippet-library";
import { useSnippetRunner } from "./use-snippet-runner";

/** Starting state of the panel, from the user's settings. */
export function useSnippetsCompanionDefaults(): CompanionDefaults {
  const { values } = useSettings("user");
  const side = values.companionSide;
  return {
    open: values.companionAutoOpen === true,
    side: side === "left" || side === "bottom" ? side : "right",
    size: typeof values.companionSize === "number" ? values.companionSize : 320,
    edgeButton: values.companionEdgeButton !== false,
  };
}

const folderKey = (name: string) => `f:${name}`;
const snippetKey = (snippet: Snippet) => `s:${snippet.id}`;

function matches(snippet: Snippet, query: string): boolean {
  return (
    snippet.name.toLowerCase().includes(query) ||
    snippet.content.toLowerCase().includes(query) ||
    (snippet.folder ?? "").toLowerCase().includes(query)
  );
}

/** Lists open terminals while the picker is open, so picking one is live. */
function TerminalPicker({
  picked,
  onChange,
}: {
  picked: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const terminals = useOpenTerminals();
  return (
    <TargetTerminals
      terminals={terminals}
      selected={picked}
      onChange={onChange}
    />
  );
}

/**
 * Snippets beside a terminal. A click runs one in that terminal, or in the
 * terminals picked with the terminal button. A note is pasted, not run.
 */
export function SnippetsCompanion({ tab, host, isVisible }: CompanionProps) {
  const { t } = useTranslation();
  const canView = usePermission("view");
  const canCreate = usePermission("create");
  const canEdit = usePermission("edit");
  const canDelete = usePermission("delete");
  const settings = useSettings("user");
  const display = readSnippetSettings(settings.values);
  const library = useSnippetLibrary(canView && isVisible);
  const { snippets, folderNames, folders } = library;
  const runner = useSnippetRunner(display.confirmExecution);
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Set<string> | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [editing, setEditing] = useState<{ snippet: Snippet | null } | null>(
    null,
  );

  const context: SnippetHostContext | null = host
    ? {
        name: host.name,
        ip: host.ip,
        username: host.username,
        port: host.port,
      }
    : null;

  async function run(snippet: Snippet) {
    if (picked.size === 0) {
      runner.runSnippet(snippet, [
        { sessionId: String(tab.id), host: context },
      ]);
      return;
    }
    const open = await invokeAction("terminal.listSessions").catch(() => []);
    const terminals = Array.isArray(open) ? (open as OpenTerminal[]) : [];
    const targets = toRunTargets(terminals, picked);
    runner.runSnippet(
      snippet,
      targets.length ? targets : [{ sessionId: String(tab.id), host: context }],
    );
  }

  const actionsFor = (snippet: Snippet): RowAction[] => {
    const owned = !snippet.isShared;
    const list: RowAction[] = [
      {
        id: "run",
        label: t(snippet.isNote ? "pasteToTerminal" : "run"),
        icon: snippet.isNote ? <NoteIcon /> : <PlayIcon />,
        onSelect: () => void run(snippet),
      },
      {
        id: "copy",
        label: t("copyToClipboard"),
        icon: <CopyIcon />,
        onSelect: () => void library.copySnippet(snippet),
      },
    ];
    if (canEdit && owned) {
      list.push({
        id: "edit",
        label: t("editSnippetTitle"),
        icon: <PencilIcon />,
        onSelect: () => setEditing({ snippet }),
      });
    }
    if (canDelete && owned) {
      list.push({
        id: "delete",
        label: t("deleteSnippet"),
        icon: <TrashIcon />,
        danger: true,
        separator: true,
        onSelect: () => void library.deleteSnippet(snippet),
      });
    }
    return list;
  };

  const query = search.trim().toLowerCase();
  const nodes = useMemo((): TreeNode[] => {
    const visible = query
      ? snippets.filter((snippet) => matches(snippet, query))
      : snippets;
    const leaf = (snippet: Snippet): TreeNode => ({
      id: snippetKey(snippet),
      label: snippet.name,
      icon: snippet.isNote ? <NoteIcon /> : <CodeSquareIcon />,
      detail: display.showCommands ? snippet.content.split("\n")[0] : undefined,
      actions: actionsFor(snippet),
    });
    const groups = folderNames
      .map((name) => ({ name, items: snippetsIn(visible, name) }))
      .filter((group) => group.items.length > 0)
      .map((group) => {
        const meta = folders.find((folder) => folder.name === group.name);
        return {
          id: folderKey(group.name),
          label: group.name,
          icon: (
            <FolderIcon
              icon={meta?.icon}
              style={meta?.color ? { color: meta.color } : undefined}
            />
          ),
          detail: String(group.items.length),
          children: group.items.map(leaf),
        };
      });
    return [...snippetsIn(visible, null).map(leaf), ...groups];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snippets, folders, folderNames, query, display.showCommands, picked]);

  if (!canView) return null;

  const openFolders =
    expanded ??
    new Set(display.foldersCollapsed ? [] : folderNames.map(folderKey));
  const shownExpanded = query
    ? new Set(folderNames.map(folderKey))
    : openFolders;
  const byKey = new Map(
    snippets.map((snippet) => [snippetKey(snippet), snippet]),
  );

  let body: React.ReactNode;
  if (library.loading && snippets.length === 0) {
    body = <LoadingState label={t("loading")} />;
  } else if (nodes.length === 0) {
    body = (
      <EmptyState
        icon={CodeSquareIcon}
        title={t(snippets.length ? "noSearchResults" : "emptyTitle")}
      />
    );
  } else {
    body = (
      <TreeList
        label={t("nav.snippets")}
        nodes={nodes}
        expanded={shownExpanded}
        onExpandedChange={setExpanded}
        onSelect={(node) => {
          const snippet = byKey.get(node.id);
          if (snippet) void run(snippet);
        }}
        canDrag={(node) => canEdit && !byKey.get(node.id)?.isShared}
        onDropNode={(sourceId, target) => {
          const moved = byKey.get(sourceId);
          if (!moved) return;
          if (target.id.startsWith("f:")) {
            void library.placeSnippet(moved, target.id.slice(2), null);
            return;
          }
          const before = byKey.get(target.id);
          if (before)
            void library.placeSnippet(moved, before.folder ?? null, before.id);
        }}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ActionRow className="px-2">
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder={t("searchPlaceholder")}
          className="min-w-0 flex-1"
        />
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              aria-pressed={picked.size > 0}
              size="icon"
              aria-label={t("targetTerminals")}
              title={t("targetTerminals")}
            >
              <TerminalIcon />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end">
            <TerminalPicker picked={picked} onChange={setPicked} />
          </PopoverContent>
        </Popover>
        {canCreate && (
          <IconButton
            label={t("newSnippet")}
            onClick={() => setEditing({ snippet: null })}
          >
            <PlusIcon />
          </IconButton>
        )}
      </ActionRow>
      {picked.size > 0 && (
        <Pane
          edge="top"
          className="flex h-row shrink-0 items-center gap-2 px-3 text-small text-fg-dim"
        >
          <span className="min-w-0 flex-1 truncate">
            {t("runsInTerminals", { count: picked.size })}
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setPicked(new Set())}
          >
            {t("selectNone")}
          </Button>
        </Pane>
      )}
      <Pane edge="top" className="min-h-0 flex-1 overflow-y-auto">
        {body}
      </Pane>
      {editing && (
        <SnippetEditor
          snippet={editing.snippet}
          folderNames={folderNames}
          onBack={() => setEditing(null)}
          onSave={async (values) => {
            const id = await library.saveSnippet(editing.snippet, values);
            if (id === null) return false;
            setEditing(null);
            return true;
          }}
        />
      )}
      {runner.dialog}
    </div>
  );
}
