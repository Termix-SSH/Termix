import { useTranslation } from "@/app-api";
import { AddButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { CodeSquareIcon } from "@/components/icons";
import { HistoryView } from "./HistoryView";
import { RunOnHostsForm } from "./RunOnHostsForm";
import { ScheduleForm } from "./ScheduleForm";
import { ScheduleSection } from "./ScheduleSection";
import type { Overlay } from "./screen-overlay";
import { SnippetDetail } from "./SnippetDetail";
import { SnippetEditor } from "./SnippetEditor";
import { SnippetShareView } from "./SnippetShareView";
import type { useScreenRun } from "./use-screen-run";
import type { useSnippetLibrary } from "./use-snippet-library";
import { targetHostsOf } from "./use-snippet-runner";

interface Can {
  create: boolean;
  edit: boolean;
  delete: boolean;
  share: boolean;
}

/** The right side of the page: the picked snippet, or what was opened. */
export function SnippetsDetail({
  overlay,
  selectedId,
  onSelect,
  onOverlay,
  onFolderUsed,
  library,
  run,
  picked,
  onPickedChange,
  can,
}: {
  overlay: Overlay | null;
  selectedId: number | null;
  onSelect: (id: number | null) => void;
  onOverlay: (overlay: Overlay | null) => void;
  /** A snippet was saved into this folder. */
  onFolderUsed: (folder: string) => void;
  library: ReturnType<typeof useSnippetLibrary>;
  run: ReturnType<typeof useScreenRun>;
  picked: Set<string>;
  onPickedChange: (picked: Set<string>) => void;
  can: Can;
}) {
  const { t } = useTranslation();
  const { snippets, folderNames, client } = library;
  const { hosts, terminals } = run;
  const close = () => onOverlay(null);

  // Looked up each time, so a restore shows the new text.
  const historyOf =
    overlay?.kind === "history"
      ? snippets.find((snippet) => snippet.id === overlay.snippetId)
      : undefined;
  if (historyOf) {
    return (
      <HistoryView
        key={historyOf.id}
        snippet={historyOf}
        client={client}
        canRestore={can.edit && !historyOf.isShared}
        onBack={close}
        onRestored={library.load}
      />
    );
  }
  if (overlay?.kind === "schedule") {
    return (
      <ScheduleForm
        key={overlay.schedule?.id ?? "new"}
        snippet={overlay.snippet}
        schedule={overlay.schedule}
        client={client}
        onBack={close}
      />
    );
  }
  if (overlay?.kind === "edit") {
    const editing = overlay;
    return (
      <SnippetEditor
        key={editing.snippet?.id ?? "new"}
        snippet={editing.snippet}
        defaultFolder={editing.folder}
        folderNames={folderNames}
        onBack={close}
        onSave={async (values, ask) => {
          const id = await library.saveSnippet(editing.snippet, values, ask);
          if (id === null) return false;
          if (values.folder) onFolderUsed(values.folder);
          if (id) onSelect(Number(id));
          close();
          return true;
        }}
      />
    );
  }
  if (overlay?.kind === "share") {
    return (
      <SnippetShareView
        target={overlay.target}
        client={client}
        onBack={close}
      />
    );
  }
  if (overlay?.kind === "hosts") {
    const running = overlay.snippet;
    return (
      <RunOnHostsForm
        key={running.id}
        snippet={running}
        initialHostIds={targetHostsOf(running, hosts).map((host) => host.id)}
        onCancel={close}
        onStart={(hostIds) => run.startOnHosts(running, hostIds)}
      />
    );
  }

  const selected = snippets.find((snippet) => snippet.id === selectedId);
  if (!selected) {
    return (
      <EmptyState
        icon={CodeSquareIcon}
        title={t(snippets.length ? "page.pick" : "emptyTitle")}
        hint={snippets.length ? undefined : t("emptyDescription")}
        action={
          snippets.length === 0 && can.create ? (
            <AddButton
              onClick={() => onOverlay({ kind: "edit", snippet: null })}
              label={t("newSnippet")}
            />
          ) : undefined
        }
      />
    );
  }
  return (
    <SnippetDetail
      snippet={selected}
      targetHostNames={targetHostsOf(selected, hosts).map(
        (host) => host.name || host.ip || String(host.id),
      )}
      terminals={terminals}
      selectedTerminals={picked}
      onSelectedTerminalsChange={onPickedChange}
      folderNames={folderNames}
      can={can}
      onRun={() => run.runInTerminal(selected, picked)}
      onRunOnHosts={() => onOverlay({ kind: "hosts", snippet: selected })}
      onCopy={() => void library.copySnippet(selected)}
      onEdit={() => onOverlay({ kind: "edit", snippet: selected })}
      onShare={() =>
        onOverlay({
          kind: "share",
          target: { kind: "snippet", snippet: selected },
        })
      }
      onHistory={() => onOverlay({ kind: "history", snippetId: selected.id })}
      schedules={
        selected.isNote ? undefined : (
          <ScheduleSection
            snippetId={selected.id}
            client={client}
            onEdit={(schedule) =>
              onOverlay({ kind: "schedule", snippet: selected, schedule })
            }
          />
        )
      }
      onMove={(folder) => void library.moveSnippet(selected, folder)}
      onShift={(step) => void library.shiftSnippet(selected, step)}
      onDelete={() =>
        void library.deleteSnippet(selected).then((gone) => {
          if (gone) onSelect(null);
        })
      }
    />
  );
}
