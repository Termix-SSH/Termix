import { useState } from "react";
import {
  invokeAction,
  useHosts,
  usePermission,
  useSettings,
  useTranslation,
  type CompanionProps,
} from "@/app-api";
import { AddButton, Button, IconButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import {
  CodeSquareIcon,
  CopyIcon,
  NoteIcon,
  PencilIcon,
  PlayIcon,
  StackIcon,
  TerminalIcon,
  TrashIcon,
} from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { PanelToolbar } from "@/components/panel-layout";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/popover";
import type { RowAction } from "@/components/row-actions";
import type { SnippetHostContext } from "../../../types/snippets/variables.js";
import { readSnippetSettings } from "./settings";
import { SnippetEditor } from "./SnippetEditor";
import { TargetTerminals, type OpenTerminal } from "./TargetTerminals";
import { toRunTargets } from "@/features/snippets/open-terminals.js";
import { useOpenTerminals } from "@/features/snippets/open-terminals.js";
import type { Snippet } from "./types";
import { SnippetList } from "./SnippetList";
import { useSnippetLibrary } from "./use-snippet-library";
import { useSnippetRunner } from "./use-snippet-runner";

async function listOpenTerminals(): Promise<OpenTerminal[]> {
  const open = await invokeAction("terminal.listSessions").catch(() => []);
  return Array.isArray(open) ? (open as OpenTerminal[]) : [];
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
  const { hosts } = useHosts();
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
        id: host.id,
        name: host.name,
        ip: host.ip,
        username: host.username,
        port: host.port,
        customFields: host.customFields,
      }
    : null;

  async function run(snippet: Snippet) {
    if (picked.size === 0) {
      runner.runSnippet(snippet, [
        { sessionId: String(tab.id), host: context },
      ]);
      return;
    }
    const terminals = await listOpenTerminals();
    const targets = toRunTargets(terminals, picked, hosts);
    runner.runSnippet(
      snippet,
      targets.length ? targets : [{ sessionId: String(tab.id), host: context }],
    );
  }

  async function runInAll(snippet: Snippet) {
    const terminals = await listOpenTerminals();
    const targets = toRunTargets(
      terminals,
      new Set(terminals.map((terminal) => terminal.id)),
      hosts,
    );
    if (targets.length) runner.runSnippet(snippet, targets);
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
      ...(snippet.isNote
        ? []
        : [
            {
              id: "run-all",
              label: t("runInAll"),
              icon: <StackIcon />,
              onSelect: () => void runInAll(snippet),
            },
          ]),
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
  if (!canView) return null;

  const openFolders =
    expanded ?? new Set(display.foldersCollapsed ? [] : folderNames);
  const toggleFolder = (name: string) => {
    const next = new Set(openFolders);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setExpanded(next);
  };

  if (editing) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <SnippetEditor
          snippet={editing.snippet}
          folderNames={folderNames}
          onBack={() => setEditing(null)}
          onSave={async (values, ask) => {
            const id = await library.saveSnippet(editing.snippet, values, ask);
            if (id === null) return false;
            setEditing(null);
            return true;
          }}
        />
        {runner.dialog}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelToolbar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder={t("searchPlaceholder")}
        onAdd={canCreate ? () => setEditing({ snippet: null }) : undefined}
        addLabel={t("newSnippet")}
        below={
          picked.size > 0 ? (
            <div className="flex min-w-0 items-center gap-2 text-small text-fg-dim">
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
            </div>
          ) : undefined
        }
      >
        <Popover>
          <PopoverTrigger asChild>
            <IconButton
              aria-pressed={picked.size > 0}
              label={t("targetTerminals")}
            >
              <TerminalIcon />
            </IconButton>
          </PopoverTrigger>
          <PopoverContent align="end">
            <TerminalPicker picked={picked} onChange={setPicked} />
          </PopoverContent>
        </Popover>
      </PanelToolbar>
      {library.loading && snippets.length === 0 ? (
        <LoadingState label={t("loading")} />
      ) : (
        <SnippetList
          hideEmpty
          snippets={snippets}
          folders={folders}
          folderNames={folderNames}
          query={query}
          openFolders={openFolders}
          onToggleFolder={toggleFolder}
          onSelect={(snippet) => void run(snippet)}
          actionsFor={actionsFor}
          showCommands={display.showCommands}
          canDrag={(snippet) => canEdit && !snippet.isShared}
          onPlace={(snippet, folder, beforeId) =>
            void library.placeSnippet(snippet, folder, beforeId)
          }
          empty={
            <EmptyState
              icon={CodeSquareIcon}
              title={t(query ? "noSearchResults" : "emptyTitle")}
              action={
                !query && canCreate ? (
                  <AddButton
                    label={t("newSnippet")}
                    onClick={() => setEditing({ snippet: null })}
                  />
                ) : undefined
              }
            />
          }
        />
      )}
      {runner.dialog}
    </div>
  );
}
