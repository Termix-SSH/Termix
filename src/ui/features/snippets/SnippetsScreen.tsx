import { useEffect, useMemo, useRef, useState } from "react";
import {
  useHosts,
  usePermission,
  useSettings,
  useTranslation,
  type PanelProps,
} from "@/app-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import {
  CodeSquareIcon,
  NoteIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  ShareAndroidIcon,
  TrashIcon,
} from "@/components/icons";
import { ListDetailLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane } from "@/components/pane";
import { RowMenuButton, type RowAction } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { TreeList, type TreeNode } from "@/components/tree-list";
import { ViewTabs } from "@/components/view-tabs";
import { useIsMobile } from "@/hooks/use-mobile";
import { docsUrl } from "@/lib/docs";
import { FolderIcon } from "./folder-icons";
import { RunOnHostsForm } from "./RunOnHostsForm";
import { RunsView } from "./RunsView";
import { readSnippetSettings, useOpenSettingsPage } from "./settings";
import { SnippetDetail } from "./SnippetDetail";
import { SnippetEditor } from "./SnippetEditor";
import { SnippetFolderDialog } from "./SnippetFolderDialog";
import { SnippetSecretsSection } from "./SnippetSecretsSection";
import { SnippetShareView, type ShareTarget } from "./SnippetShareView";
import { toRunTargets, useOpenTerminals } from "./TargetTerminals";
import { parseHostFilter, type Snippet, type SnippetFolder } from "./types";
import { snippetsIn, useSnippetLibrary } from "./use-snippet-library";
import { useSnippetRunner, type TargetHost } from "./use-snippet-runner";

const DOCS_URL = docsUrl("snippetsGuide");

type View = "library" | "runs" | "secrets";

type Overlay =
  | { kind: "edit"; snippet: Snippet | null; folder?: string }
  | { kind: "share"; target: ShareTarget }
  | { kind: "folder"; folder: SnippetFolder | null; editName: string | null }
  | { kind: "hosts"; snippet: Snippet };

function matches(snippet: Snippet, query: string): boolean {
  return (
    snippet.name.toLowerCase().includes(query) ||
    (snippet.description ?? "").toLowerCase().includes(query) ||
    snippet.content.toLowerCase().includes(query)
  );
}

/**
 * The Snippets page, for looking after snippets: folders and snippets on
 * the left, the picked one on the right, plus the run history and secrets.
 * Running them day to day happens in the list beside a terminal.
 */
export function SnippetsScreen({ targetTab, tabData }: PanelProps) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const canView = usePermission("view");
  const canCreate = usePermission("create");
  const canEdit = usePermission("edit");
  const canDelete = usePermission("delete");
  const canShare = usePermission("share");
  const settings = useSettings("user");
  const display = readSnippetSettings(settings.values);
  const openSettingsPage = useOpenSettingsPage();
  const library = useSnippetLibrary(canView);
  const { snippets, folders, folderNames } = library;
  const runner = useSnippetRunner(display.confirmExecution);
  const terminals = useOpenTerminals();
  const { hosts } = useHosts();
  const [view, setView] = useState<View>("library");
  const [openRunId, setOpenRunId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [expanded, setExpanded] = useState<Set<string> | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const overwriteRef = useRef(false);

  // A finished run in the bottom bar opens its results here.
  const linkedRunId = typeof tabData?.runId === "string" ? tabData.runId : null;
  useEffect(() => {
    if (!linkedRunId) return;
    setView("runs");
    setOpenRunId(linkedRunId);
  }, [linkedRunId, tabData]);

  useEffect(() => {
    setPicked((prev) => {
      const open = new Set(terminals.map((terminal) => terminal.id));
      const next = new Set([...prev].filter((id) => open.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [terminals]);

  const hostsById = useMemo(
    () => new Map(hosts.map((host) => [Number(host.id), host])),
    [hosts],
  );
  const targetHostsOf = (snippet: Snippet): TargetHost[] =>
    snippet.isNote
      ? []
      : parseHostFilter(snippet.hostFilter).flatMap((id) => {
          const host = hostsById.get(id);
          return host
            ? [
                {
                  id,
                  name: host.name,
                  ip: host.ip,
                  username: host.username,
                  port: host.port,
                },
              ]
            : [];
        });

  const query = search.trim().toLowerCase();
  const folderKey = (name: string) => `f:${name}`;
  const openFolders =
    expanded ??
    new Set(display.foldersCollapsed ? [] : folderNames.map(folderKey));
  const shownExpanded = query
    ? new Set(folderNames.map(folderKey))
    : openFolders;

  function runInTerminal(snippet: Snippet) {
    const targets = toRunTargets(terminals, picked);
    if (targets.length > 0) {
      runner.runSnippet(snippet, targets);
      return;
    }
    if (!targetTab && terminals.length === 0 && targetHostsOf(snippet).length) {
      setOverlay({ kind: "hosts", snippet });
      return;
    }
    runner.runOnActive(
      snippet,
      targetTab?.host
        ? {
            name: targetTab.host.name,
            ip: targetTab.host.ip,
            username: targetTab.host.username,
            port: targetTab.host.port,
          }
        : null,
      targetTab?.id,
    );
  }

  function startOnHosts(snippet: Snippet, hostIds: number[]) {
    const chosen = hostIds.map((id) => {
      const host = hostsById.get(id);
      return {
        id,
        name: host?.name,
        ip: host?.ip,
        username: host?.username,
        port: host?.port,
      };
    });
    setOverlay(null);
    runner.runOnHosts(snippet, chosen, (runId) => {
      setOpenRunId(runId);
      setView("runs");
    });
  }

  const snippetActions = (snippet: Snippet): RowAction[] => {
    const owned = !snippet.isShared;
    const list: RowAction[] = [
      {
        id: "run",
        label: t(snippet.isNote ? "pasteToTerminal" : "run"),
        icon: snippet.isNote ? <NoteIcon /> : <PlayIcon />,
        onSelect: () => runInTerminal(snippet),
      },
    ];
    if (canEdit && owned) {
      list.push({
        id: "edit",
        label: t("editSnippetTitle"),
        icon: <PencilIcon />,
        onSelect: () => setOverlay({ kind: "edit", snippet }),
      });
    }
    if (canShare && owned) {
      list.push({
        id: "share",
        label: t("shareSnippet"),
        icon: <ShareAndroidIcon />,
        onSelect: () =>
          setOverlay({ kind: "share", target: { kind: "snippet", snippet } }),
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

  const folderOf = (name: string) =>
    folders.find((folder) => folder.name === name) ?? null;
  const folderActions = (name: string): RowAction[] => {
    const list: RowAction[] = [];
    if (canCreate) {
      list.push({
        id: "add",
        label: t("addSnippetHere"),
        icon: <PlusIcon />,
        onSelect: () =>
          setOverlay({ kind: "edit", snippet: null, folder: name }),
      });
    }
    if (canEdit) {
      list.push({
        id: "edit",
        label: t("editFolderTitle"),
        icon: <PencilIcon />,
        onSelect: () =>
          setOverlay({
            kind: "folder",
            folder: folderOf(name),
            editName: name,
          }),
      });
    }
    if (canShare) {
      list.push({
        id: "share",
        label: t("shareFolder"),
        icon: <ShareAndroidIcon />,
        onSelect: () =>
          setOverlay({ kind: "share", target: { kind: "folder", name } }),
      });
    }
    if (canDelete) {
      list.push({
        id: "delete",
        label: t("deleteFolder"),
        icon: <TrashIcon />,
        danger: true,
        separator: true,
        onSelect: () => void library.deleteFolder(name),
      });
    }
    return list;
  };

  const snippetNode = (snippet: Snippet): TreeNode => ({
    id: `s:${snippet.id}`,
    label: snippet.name,
    icon: snippet.isNote ? <NoteIcon /> : <CodeSquareIcon />,
    detail: snippet.isShared ? t("sharedBadge") : undefined,
    actions: snippetActions(snippet),
  });

  const nodes: TreeNode[] = useMemo(() => {
    const visible = query
      ? snippets.filter((s) => matches(s, query))
      : snippets;
    const root = snippetsIn(visible, null).map(snippetNode);
    const groups = folderNames
      .map((name) => ({ name, items: snippetsIn(visible, name) }))
      .filter((group) => !query || group.items.length > 0)
      .map((group) => {
        const meta = folderOf(group.name);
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
          children: group.items.map(snippetNode),
          actions: folderActions(group.name),
        };
      });
    return [...root, ...groups];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    snippets,
    folders,
    folderNames,
    query,
    canEdit,
    canDelete,
    canShare,
    canCreate,
    terminals,
    picked,
    targetTab,
  ]);

  if (!canView) return null;

  const selectedSnippet = selectedId?.startsWith("s:")
    ? (snippets.find((s) => `s:${s.id}` === selectedId) ?? null)
    : null;
  const selectedFolder = selectedId?.startsWith("f:")
    ? selectedId.slice(2)
    : null;

  const nav = (
    <ViewTabs
      label={t("nav.snippets")}
      value={view}
      onChange={(next) => {
        setView(next);
        setOpenRunId(null);
      }}
      tabs={[
        { id: "library", label: t("page.library") },
        { id: "runs", label: t("runs.title") },
        { id: "secrets", label: t("secrets.title") },
      ]}
    />
  );

  const menu: RowAction[] = [];
  if (canCreate) {
    menu.push({
      id: "folder",
      label: t("newFolder"),
      onSelect: () =>
        setOverlay({ kind: "folder", folder: null, editName: null }),
    });
  }
  menu.push(
    {
      id: "expand",
      label: t("expandAll"),
      onSelect: () => setExpanded(new Set(folderNames.map(folderKey))),
    },
    {
      id: "collapse",
      label: t("collapseAll"),
      onSelect: () => setExpanded(new Set()),
    },
  );
  if (canCreate) {
    menu.push(
      {
        id: "import",
        label: t("importSkipExisting"),
        separator: true,
        onSelect: () => {
          overwriteRef.current = false;
          fileRef.current?.click();
        },
      },
      {
        id: "import-over",
        label: t("importOverwrite"),
        onSelect: () => {
          overwriteRef.current = true;
          fileRef.current?.click();
        },
      },
    );
  }
  menu.push(
    {
      id: "export",
      label: t("exportSnippets"),
      disabled: snippets.length === 0,
      separator: !canCreate,
      onSelect: () => void library.exportAll(),
    },
    {
      id: "settings",
      label: t("settingsTitle"),
      separator: true,
      onSelect: openSettingsPage,
    },
    {
      id: "docs",
      label: t("docsLink"),
      onSelect: () => window.open(DOCS_URL, "_blank", "noreferrer"),
    },
  );

  const topRow = (
    <ActionRow
      end={
        view === "library" ? (
          <>
            {canCreate && (
              <Button
                variant="primary"
                aria-label={isMobile ? t("newSnippet") : undefined}
                onClick={() => setOverlay({ kind: "edit", snippet: null })}
              >
                <PlusIcon />
                {!isMobile && t("newSnippet")}
              </Button>
            )}
            <RowMenuButton actions={menu} />
          </>
        ) : undefined
      }
    >
      {nav}
    </ActionRow>
  );

  let detail: React.ReactNode;
  if (selectedSnippet) {
    detail = (
      <SnippetDetail
        snippet={selectedSnippet}
        targetHostNames={targetHostsOf(selectedSnippet).map(
          (host) => host.name || host.ip || String(host.id),
        )}
        terminals={terminals}
        selectedTerminals={picked}
        onSelectedTerminalsChange={setPicked}
        folderNames={folderNames}
        can={{ edit: canEdit, delete: canDelete, share: canShare }}
        onRun={() => runInTerminal(selectedSnippet)}
        onRunOnHosts={() =>
          setOverlay({ kind: "hosts", snippet: selectedSnippet })
        }
        onCopy={() => void library.copySnippet(selectedSnippet)}
        onEdit={() => setOverlay({ kind: "edit", snippet: selectedSnippet })}
        onShare={() =>
          setOverlay({
            kind: "share",
            target: { kind: "snippet", snippet: selectedSnippet },
          })
        }
        onMove={(folder) => void library.moveSnippet(selectedSnippet, folder)}
        onShift={(step) => void library.shiftSnippet(selectedSnippet, step)}
        onDelete={() =>
          void library.deleteSnippet(selectedSnippet).then((gone) => {
            if (gone) setSelectedId(null);
          })
        }
      />
    );
  } else if (selectedFolder !== null) {
    const actions = folderActions(selectedFolder);
    detail = (
      <div className="flex min-h-0 flex-1 flex-col">
        <ActionRow end={<RowMenuButton actions={actions.slice(1)} />}>
          {canCreate && (
            <Button
              variant="primary"
              onClick={() =>
                setOverlay({
                  kind: "edit",
                  snippet: null,
                  folder: selectedFolder,
                })
              }
            >
              <PlusIcon />
              {t("addSnippetHere")}
            </Button>
          )}
        </ActionRow>
        <Pane edge="top" className="flex flex-col gap-2 p-4">
          <h2 className="text-medium font-strong text-fg">{selectedFolder}</h2>
          <p className="text-normal text-fg-dim">
            {t("page.folderCount", {
              count: snippetsIn(snippets, selectedFolder).length,
            })}
          </p>
        </Pane>
      </div>
    );
  } else {
    detail = (
      <EmptyState
        icon={CodeSquareIcon}
        title={t(snippets.length ? "page.pick" : "emptyTitle")}
        hint={snippets.length ? undefined : t("emptyDescription")}
      />
    );
  }

  let body: React.ReactNode;
  if (view === "runs") {
    body = (
      <RunsView
        client={library.client}
        nav={nav}
        openRunId={openRunId}
        onOpenRun={setOpenRunId}
      />
    );
  } else if (view === "secrets") {
    body = (
      <>
        {topRow}
        <Pane edge="top" className="min-h-0 flex-1 overflow-y-auto p-4">
          <SnippetSecretsSection />
        </Pane>
      </>
    );
  } else {
    body = (
      <>
        {topRow}
        <Pane edge="top" className="flex min-h-0 flex-1">
          <ListDetailLayout
            listHeader={
              <SearchBox
                value={search}
                onChange={setSearch}
                placeholder={t("searchPlaceholder")}
              />
            }
            list={
              library.loading ? (
                <LoadingState label={t("loading")} />
              ) : nodes.length === 0 ? (
                <EmptyState
                  icon={CodeSquareIcon}
                  title={t(query ? "noSearchResults" : "emptyTitle")}
                />
              ) : (
                <TreeList
                  label={t("nav.snippets")}
                  nodes={nodes}
                  expanded={shownExpanded}
                  onExpandedChange={setExpanded}
                  selectedId={selectedId}
                  onSelect={(node) => {
                    setSelectedId(node.id);
                    if (node.id.startsWith("s:")) setShowDetail(true);
                  }}
                  canDrag={(node) =>
                    canEdit &&
                    node.id.startsWith("s:") &&
                    !snippets.find((s) => `s:${s.id}` === node.id)?.isShared
                  }
                  onDropNode={(sourceId, target) => {
                    const moved = snippets.find(
                      (s) => `s:${s.id}` === sourceId,
                    );
                    if (!moved) return;
                    if (target.id.startsWith("f:")) {
                      void library.placeSnippet(
                        moved,
                        target.id.slice(2),
                        null,
                      );
                      return;
                    }
                    const before = snippets.find(
                      (s) => `s:${s.id}` === target.id,
                    );
                    if (before) {
                      void library.placeSnippet(
                        moved,
                        before.folder ?? null,
                        before.id,
                      );
                    }
                  }}
                  onOpen={(node) => {
                    const snippet = snippets.find(
                      (s) => `s:${s.id}` === node.id,
                    );
                    if (snippet) runInTerminal(snippet);
                  }}
                />
              )
            }
            detail={detail}
            showDetail={showDetail && selectedId !== null}
            onBack={() => setShowDetail(false)}
          />
        </Pane>
      </>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {body}
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void library.importFile(file, overwriteRef.current);
        }}
      />
      {overlay?.kind === "edit" && (
        <SnippetEditor
          snippet={overlay.snippet}
          defaultFolder={overlay.folder}
          folderNames={folderNames}
          onBack={() => setOverlay(null)}
          onSave={async (values) => {
            const id = await library.saveSnippet(overlay.snippet, values);
            if (id === null) return false;
            if (values.folder) {
              setExpanded((prev) =>
                new Set(prev ?? openFolders).add(folderKey(values.folder)),
              );
            }
            if (id) setSelectedId(`s:${id}`);
            setOverlay(null);
            return true;
          }}
        />
      )}
      {overlay?.kind === "share" && (
        <SnippetShareView
          target={overlay.target}
          client={library.client}
          onBack={() => setOverlay(null)}
        />
      )}
      {overlay?.kind === "folder" && (
        <SnippetFolderDialog
          folder={
            overlay.folder ??
            (overlay.editName
              ? { name: overlay.editName, color: null, icon: null }
              : null)
          }
          onClose={() => setOverlay(null)}
          onSave={async (values) => {
            const ok = await library.saveFolder(
              overlay.editName,
              overlay.folder !== null,
              values,
            );
            if (!ok) return;
            if (
              overlay.editName &&
              selectedId === folderKey(overlay.editName)
            ) {
              setSelectedId(folderKey(values.name));
            }
            setOverlay(null);
          }}
        />
      )}
      {overlay?.kind === "hosts" && (
        <RunOnHostsForm
          snippet={overlay.snippet}
          initialHostIds={targetHostsOf(overlay.snippet).map((host) => host.id)}
          onCancel={() => setOverlay(null)}
          onStart={(hostIds) => startOnHosts(overlay.snippet, hostIds)}
        />
      )}
      {runner.dialog}
    </div>
  );
}
