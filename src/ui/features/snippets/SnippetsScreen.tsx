import { useOpenSettingsPage } from "@/hooks/use-open-settings-page";
import { useEffect, useRef, useState } from "react";
import {
  usePermission,
  useSettings,
  useTranslation,
  type PanelProps,
} from "@/app-api";
import { AddButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { CodeSquareIcon } from "@/components/icons";
import { ListDetailLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane } from "@/components/pane";
import { RowMenuButton } from "@/components/row-actions";
import { DeferredSearchBox } from "@/components/search-box";
import { ViewTabs } from "@/components/view-tabs";
import { useIsMobile } from "@/hooks/use-mobile";
import { docsUrl } from "@/lib/docs";
import { RunsView } from "./RunsView";
import {
  folderRowActions,
  pageMenuActions,
  snippetRowActions,
} from "./screen-actions";
import type { Overlay } from "./screen-overlay";
import { readSnippetSettings } from "./settings";
import { SnippetFolderDialog } from "./SnippetFolderDialog";
import { SnippetSecretsSection } from "./SnippetSecretsSection";
import { SnippetList } from "./SnippetList";
import { SnippetsDetail } from "./SnippetsDetail";
import type { Snippet } from "./types";
import { useScreenRun } from "./use-screen-run";
import { useSnippetLibrary } from "./use-snippet-library";

const DOCS_URL = docsUrl("snippetsGuide");

type View = "library" | "runs" | "secrets";

/**
 * The Snippets page, for looking after snippets: folders and snippets on
 * the left, the picked one on the right, plus the run history and secrets.
 * Running them day to day happens in the list beside a terminal.
 */
export function SnippetsScreen({ targetTab, tabData }: PanelProps) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const canView = usePermission("view");
  const can = {
    create: usePermission("create"),
    edit: usePermission("edit"),
    delete: usePermission("delete"),
    share: usePermission("share"),
  };
  const settings = useSettings("user");
  const display = readSnippetSettings(settings.values);
  const openSettingsPage = useOpenSettingsPage();
  const library = useSnippetLibrary(canView);
  const { snippets, folders, folderNames } = library;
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
  const run = useScreenRun({
    targetTab,
    confirmExecution: display.confirmExecution,
    onOverlay: setOverlay,
    onRunStarted: (runId) => {
      setOpenRunId(runId);
      setView("runs");
    },
  });
  const { terminals } = run;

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

  const runPicked = (snippet: Snippet) => run.runInTerminal(snippet, picked);

  const snippetActions = (snippet: Snippet) =>
    snippetRowActions(snippet, {
      t,
      can,
      hasTerminals: terminals.length > 0,
      onRun: () => runPicked(snippet),
      onRunInAll: () => run.runInAll(snippet),
      onOverlay: setOverlay,
      onDelete: () => void library.deleteSnippet(snippet),
    });

  const folderActions = (name: string) =>
    folderRowActions(name, {
      t,
      can,
      folders,
      onOverlay: setOverlay,
      onDelete: () => void library.deleteFolder(name),
    });

  if (!canView) return null;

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

  const menu = pageMenuActions({
    t,
    canCreate: can.create,
    canExport: snippets.length > 0,
    onNewFolder: () =>
      setOverlay({ kind: "folder", folder: null, editName: null }),
    onExpandAll: () => setExpanded(new Set(folderNames)),
    onCollapseAll: () => setExpanded(new Set()),
    onImport: (overwrite) => {
      overwriteRef.current = overwrite;
      fileRef.current?.click();
    },
    onExport: () => void library.exportAll(),
    onSettings: () => openSettingsPage("plugin:snippets"),
    onDocs: () => window.open(DOCS_URL, "_blank", "noreferrer"),
  });

  const topRow = (
    <ActionRow
      end={
        view === "library" ? (
          <>
            {can.create && (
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
  const detail = (
    <SnippetsDetail
      overlay={overlay}
      selectedId={selectedId}
      onSelect={setSelectedId}
      onOverlay={setOverlay}
      onFolderUsed={(folder) =>
        setExpanded((prev) => new Set(prev ?? openFolders).add(folder))
      }
      library={library}
      run={run}
      picked={picked}
      onPickedChange={setPicked}
      can={can}
    />
  );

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
              <DeferredSearchBox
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
                  onOpen={runPicked}
                  actionsFor={snippetActions}
                  folderActions={folderActions}
                  canDrag={(snippet) => can.edit && !snippet.isShared}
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
      {run.dialog}
    </div>
  );
}
