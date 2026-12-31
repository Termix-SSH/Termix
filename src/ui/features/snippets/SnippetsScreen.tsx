import { useOpenSettingsPage } from "@/hooks/use-open-settings-page";
import { useEffect, useRef, useState } from "react";
import {
  useHosts,
  usePermission,
  useSettings,
  useTranslation,
  type PanelProps,
} from "@/app-api";
import { AddButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import {
  CodeSquareIcon,
  NoteIcon,
  PencilIcon,
  PlayIcon,
  StackIcon,
  PlusIcon,
  ShareAndroidIcon,
  TrashIcon,
} from "@/components/icons";
import { ListDetailLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane } from "@/components/pane";
import { RowMenuButton, type RowAction } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { ViewTabs } from "@/components/view-tabs";
import { useIsMobile } from "@/hooks/use-mobile";
import { docsUrl } from "@/lib/docs";
import type { SnippetSchedule } from "../../../types/snippets/schedules.js";
import { HistoryView } from "./HistoryView";
import { RunOnHostsForm } from "./RunOnHostsForm";
import { ScheduleForm } from "./ScheduleForm";
import { ScheduleSection } from "./ScheduleSection";
import { RunsView } from "./RunsView";
import { readSnippetSettings } from "./settings";
import { SnippetDetail } from "./SnippetDetail";
import { SnippetEditor } from "./SnippetEditor";
import { SnippetFolderDialog } from "./SnippetFolderDialog";
import { SnippetSecretsSection } from "./SnippetSecretsSection";
import { SnippetList } from "./SnippetList";
import { SnippetShareView, type ShareTarget } from "./SnippetShareView";
import { toRunTargets } from "@/features/snippets/open-terminals.js";
import { useOpenTerminals } from "@/features/snippets/open-terminals.js";
import { type Snippet, type SnippetFolder } from "./types";
import { useSnippetLibrary } from "./use-snippet-library";
import { targetHostsOf, useSnippetRunner } from "./use-snippet-runner";

const DOCS_URL = docsUrl("snippetsGuide");

type View = "library" | "runs" | "secrets";

type Overlay =
  | { kind: "edit"; snippet: Snippet | null; folder?: string }
  | { kind: "share"; target: ShareTarget }
  | { kind: "folder"; folder: SnippetFolder | null; editName: string | null }
  | { kind: "hosts"; snippet: Snippet }
  | { kind: "history"; snippetId: number }
  | {
      kind: "schedule";
      snippet: Snippet;
      schedule: SnippetSchedule | null;
    };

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
  const [selectedId, setSelectedId] = useState<number | null>(null);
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

  const query = search.trim().toLowerCase();
  const openFolders =
    expanded ?? new Set(display.foldersCollapsed ? [] : folderNames);
  const toggleFolder = (name: string) =>
    setExpanded(() => {
      const next = new Set(openFolders);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  function runInTerminal(snippet: Snippet) {
    const targets = toRunTargets(terminals, picked, hosts);
    if (targets.length > 0) {
      runner.runSnippet(snippet, targets);
      return;
    }
    if (
      !targetTab &&
      terminals.length === 0 &&
      targetHostsOf(snippet, hosts).length
    ) {
      setOverlay({ kind: "hosts", snippet });
      return;
    }
    runner.runOnActive(
      snippet,
      targetTab?.host
        ? {
            id: targetTab.host.id,
            name: targetTab.host.name,
            ip: targetTab.host.ip,
            username: targetTab.host.username,
            port: targetTab.host.port,
            customFields: targetTab.host.customFields,
          }
        : null,
      targetTab?.id,
    );
  }

  function startOnHosts(snippet: Snippet, hostIds: number[]) {
    const chosen = hostIds.map((id) => {
      const host = hosts.find((entry) => Number(entry.id) === id);
      return {
        id,
        name: host?.name,
        ip: host?.ip,
        username: host?.username,
        port: host?.port,
        customFields: host?.customFields,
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
    if (!snippet.isNote) {
      list.push({
        id: "run-all",
        label: t("runInAll"),
        icon: <StackIcon />,
        disabled: terminals.length === 0,
        onSelect: () =>
          runner.runSnippet(
            snippet,
            toRunTargets(
              terminals,
              new Set(terminals.map((terminal) => terminal.id)),
              hosts,
            ),
          ),
      });
    }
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

  if (!canView) return null;

  const selectedSnippet =
    snippets.find((snippet) => snippet.id === selectedId) ?? null;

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
      onSelect: () => setExpanded(new Set(folderNames)),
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
      onSelect: () => openSettingsPage("plugin:snippets"),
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
              <AddButton
                variant="primary"
                onClick={() => setOverlay({ kind: "edit", snippet: null })}
                label={t("newSnippet")}
                compact={isMobile}
              />
            )}
            <RowMenuButton actions={menu} />
          </>
        ) : undefined
      }
    >
      {nav}
    </ActionRow>
  );

  const closeOverlay = () => setOverlay(null);
  // Looked up each time, so a restore shows the new text.
  const historyOf =
    overlay?.kind === "history"
      ? snippets.find((snippet) => snippet.id === overlay.snippetId)
      : undefined;
  let detail: React.ReactNode;
  if (historyOf) {
    detail = (
      <HistoryView
        key={historyOf.id}
        snippet={historyOf}
        client={library.client}
        canRestore={canEdit && !historyOf.isShared}
        onBack={closeOverlay}
        onRestored={library.load}
      />
    );
  } else if (overlay?.kind === "schedule") {
    detail = (
      <ScheduleForm
        key={overlay.schedule?.id ?? "new"}
        snippet={overlay.snippet}
        schedule={overlay.schedule}
        client={library.client}
        onBack={closeOverlay}
      />
    );
  } else if (overlay?.kind === "edit") {
    const editing = overlay;
    detail = (
      <SnippetEditor
        key={editing.snippet?.id ?? "new"}
        snippet={editing.snippet}
        defaultFolder={editing.folder}
        folderNames={folderNames}
        onBack={closeOverlay}
        onSave={async (values, ask) => {
          const id = await library.saveSnippet(editing.snippet, values, ask);
          if (id === null) return false;
          if (values.folder) {
            setExpanded((prev) =>
              new Set(prev ?? openFolders).add(values.folder),
            );
          }
          if (id) setSelectedId(Number(id));
          closeOverlay();
          return true;
        }}
      />
    );
  } else if (overlay?.kind === "share") {
    detail = (
      <SnippetShareView
        target={overlay.target}
        client={library.client}
        onBack={closeOverlay}
      />
    );
  } else if (overlay?.kind === "hosts") {
    const running = overlay.snippet;
    detail = (
      <RunOnHostsForm
        key={running.id}
        snippet={running}
        initialHostIds={targetHostsOf(running, hosts).map((host) => host.id)}
        onCancel={closeOverlay}
        onStart={(hostIds) => startOnHosts(running, hostIds)}
      />
    );
  } else if (selectedSnippet) {
    detail = (
      <SnippetDetail
        snippet={selectedSnippet}
        targetHostNames={targetHostsOf(selectedSnippet, hosts).map(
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
        onHistory={() =>
          setOverlay({ kind: "history", snippetId: selectedSnippet.id })
        }
        schedules={
          selectedSnippet.isNote ? undefined : (
            <ScheduleSection
              snippetId={selectedSnippet.id}
              client={library.client}
              onEdit={(schedule) =>
                setOverlay({
                  kind: "schedule",
                  snippet: selectedSnippet,
                  schedule,
                })
              }
            />
          )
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
  } else {
    detail = (
      <EmptyState
        icon={CodeSquareIcon}
        title={t(snippets.length ? "page.pick" : "emptyTitle")}
        hint={snippets.length ? undefined : t("emptyDescription")}
        action={
          snippets.length === 0 && canCreate ? (
            <AddButton
              onClick={() => setOverlay({ kind: "edit", snippet: null })}
              label={t("newSnippet")}
            />
          ) : undefined
        }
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
    body = <SnippetSecretsSection nav={nav} />;
  } else {
    body = (
      <>
        {topRow}
        <Pane edge="top" className="flex min-h-0 flex-1">
          <ListDetailLayout
            widerList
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
              ) : (
                <SnippetList
                  snippets={snippets}
                  folders={folders}
                  folderNames={folderNames}
                  query={query}
                  openFolders={openFolders}
                  onToggleFolder={toggleFolder}
                  selectedId={overlay ? null : selectedId}
                  onSelect={(snippet) => {
                    setOverlay(null);
                    setSelectedId(snippet.id);
                    setShowDetail(true);
                  }}
                  onOpen={runInTerminal}
                  actionsFor={snippetActions}
                  folderActions={folderActions}
                  canDrag={(snippet) => canEdit && !snippet.isShared}
                  onPlace={(snippet, folder, beforeId) =>
                    void library.placeSnippet(snippet, folder, beforeId)
                  }
                  empty={
                    <EmptyState
                      icon={CodeSquareIcon}
                      title={t(query ? "noSearchResults" : "emptyTitle")}
                    />
                  }
                />
              )
            }
            detail={detail}
            showDetail={!!overlay || (showDetail && selectedId !== null)}
            onBack={() => {
              if (overlay) closeOverlay();
              else setShowDetail(false);
            }}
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
      {overlay?.kind === "folder" && (
        <SnippetFolderDialog
          folder={
            overlay.folder ??
            (overlay.editName
              ? { name: overlay.editName, color: null, icon: null }
              : null)
          }
          onClose={closeOverlay}
          onSave={async (values) => {
            const ok = await library.saveFolder(
              overlay.editName,
              overlay.folder !== null,
              values,
            );
            if (!ok) return;
            closeOverlay();
          }}
        />
      )}
      {runner.dialog}
    </div>
  );
}
