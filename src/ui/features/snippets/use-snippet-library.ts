import { useCallback, useEffect, useMemo, useState } from "react";
import { usePluginApi, useTranslation } from "@/app-api";
import { toast } from "sonner";
import { useConfirm } from "@/components/surface/surface-scope";
import { looksLikeSecret } from "@/types/command-secrets";
import { copyToClipboard } from "@/lib/clipboard";
import { createSnippetsApi } from "./snippets-api";
import type { FolderFormValues } from "./SnippetFolderDialog";
import {
  type SnippetFormValues,
  snippetFormValues,
  SNIPPET_FIELDS,
  SNIPPET_LABELS,
} from "./snippet-form";
import { type Snippet, type SnippetFolder } from "./types";
import { apiErrorMessage } from "@/lib/error-message";
import { flatShape } from "@/edit-conflict/merge";
import { saveMerged, type AskConflict } from "@/edit-conflict/save";

const SNIPPET_SHAPE = flatShape<SnippetFormValues>(SNIPPET_FIELDS);

/** Every folder name, from folder rows and from what snippets point at. */
export function allFolderNames(
  folders: SnippetFolder[],
  snippets: Snippet[],
): string[] {
  return Array.from(
    new Set([
      ...folders.map((f) => f.name),
      ...snippets.flatMap((s) => (s.folder ? [s.folder] : [])),
    ]),
  ).sort((a, b) => a.localeCompare(b));
}

/** Snippets in one folder (null for none) in their saved order. */
export function snippetsIn(snippets: Snippet[], folder: string | null) {
  return snippets
    .filter((s) => (s.folder ?? null) === folder)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

/**
 * The user's snippets and folders, and everything the page does to them.
 * Each change reloads the list and says how it went in a toast.
 */
export function useSnippetLibrary(enabled: boolean) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const client = useMemo(() => createSnippetsApi(api), [api]);
  const confirm = useConfirm();
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [folders, setFolders] = useState<SnippetFolder[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    try {
      const [snippetList, folderList] = await Promise.all([
        client.list(),
        client.listFolders(),
      ]);
      setSnippets(Array.isArray(snippetList) ? snippetList : []);
      setFolders(Array.isArray(folderList) ? folderList : []);
    } catch (err) {
      toast.error(apiErrorMessage(err, t("loadFailed")));
    } finally {
      setLoading(false);
    }
  }, [enabled, client, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const folderNames = useMemo(
    () => allFolderNames(folders, snippets),
    [folders, snippets],
  );

  /**
   * Saves the form. Returns the saved snippet's id, or null when it failed
   * or the question about someone else's change was cancelled.
   */
  async function saveSnippet(
    editing: Snippet | null,
    form: SnippetFormValues,
    ask: AskConflict<SnippetFormValues>,
  ): Promise<number | null> {
    const bodyOf = (values: SnippetFormValues) => ({
      name: values.name.trim(),
      content: values.content.trim(),
      description: values.description.trim() || null,
      folder: values.folder || null,
      isNote: values.isNote,
      hostFilter:
        !values.isNote && values.hostIds.length > 0 ? values.hostIds : null,
    });
    try {
      let id: number;
      if (editing) {
        const saved = await saveMerged({
          shape: SNIPPET_SHAPE,
          base: snippetFormValues(editing),
          mine: form,
          version: editing.editVersion,
          send: (values, editVersion) =>
            client.update(editing.id, { ...bodyOf(values), editVersion }),
          read: (current) => ({
            value: snippetFormValues(current as unknown as Snippet),
            version: current.editVersion,
          }),
          ask,
        });
        if (!saved) return null;
        id = editing.id;
        toast.success(t("updateSuccess"), {
          description:
            saved.taken.length > 0
              ? t("mergedWithOthers", {
                  fields: saved.taken
                    .map((part) => t(SNIPPET_LABELS[part]))
                    .join(", "),
                })
              : undefined,
        });
      } else {
        const created = (await client.create(bodyOf(form))) as { id?: number };
        id = Number(created?.id ?? 0);
        toast.success(t("createSuccess"));
      }
      await load();
      return id;
    } catch (err) {
      toast.error(
        apiErrorMessage(err, t(editing ? "updateFailed" : "createFailed")),
      );
      return null;
    }
  }

  async function deleteSnippet(snippet: Snippet): Promise<boolean> {
    const ok = await confirm({
      title: t("deleteSnippetConfirm", { name: snippet.name }),
      confirmLabel: t("delete"),
      cancelLabel: t("cancel"),
    });
    if (!ok) return false;
    try {
      await client.remove(snippet.id);
      toast.success(t("deleteSuccess"));
      await load();
      return true;
    } catch (err) {
      toast.error(apiErrorMessage(err, t("deleteFailed")));
      return false;
    }
  }

  async function moveSnippet(snippet: Snippet, folder: string | null) {
    try {
      await client.update(snippet.id, { folder });
      await load();
    } catch (err) {
      toast.error(apiErrorMessage(err, t("updateFailed")));
    }
  }

  /** Puts a snippet at a place in a folder (null is the top level). */
  async function placeSnippet(
    snippet: Snippet,
    folder: string | null,
    beforeId: number | null,
  ) {
    const group = snippetsIn(snippets, folder).filter(
      (s) => s.id !== snippet.id,
    );
    const at =
      beforeId === null ? -1 : group.findIndex((s) => s.id === beforeId);
    group.splice(at < 0 ? group.length : at, 0, snippet);
    const ordered = group.map((s, order) => ({ ...s, folder, order }));
    const byId = new Map(ordered.map((s) => [s.id, s]));
    setSnippets((prev) => prev.map((s) => byId.get(s.id) ?? s));
    try {
      await client.reorder(
        ordered.map((s) => ({
          id: s.id,
          order: s.order,
          folder: folder ?? "",
        })),
      );
    } catch (err) {
      toast.error(apiErrorMessage(err, t("reorderFailed")));
      await load();
    }
  }

  /** Moves a snippet one place up or down inside its folder. */
  async function shiftSnippet(snippet: Snippet, step: -1 | 1) {
    const folder = snippet.folder ?? null;
    const group = snippetsIn(snippets, folder);
    const index = group.findIndex((s) => s.id === snippet.id);
    const target = index + step;
    if (index < 0 || target < 0 || target >= group.length) return;
    const before = step < 0 ? group[target] : group[target + 1];
    await placeSnippet(snippet, folder, before?.id ?? null);
  }

  async function copySnippet(snippet: Snippet) {
    const ok = await copyToClipboard(snippet.content, {
      secret: looksLikeSecret(snippet.content),
    });
    if (ok) toast.success(t("copySuccess"));
    else toast.error(t("copyFailed"));
  }

  /** Creates a folder (editName null) or renames and restyles one. */
  async function saveFolder(
    editName: string | null,
    hasRow: boolean,
    values: FolderFormValues,
  ): Promise<boolean> {
    try {
      if (editName === null) {
        await client.createFolder(values);
        toast.success(t("folderCreateSuccess"));
      } else {
        // A folder named only on its snippets gets a metadata row first.
        if (!hasRow) await client.createFolder({ name: editName });
        if (values.name !== editName) {
          await client.renameFolder(editName, values.name);
        }
        await client.updateFolderMetadata(values.name, {
          color: values.color,
          icon: values.icon,
        });
        toast.success(t("folderEditSuccess"));
      }
      await load();
      return true;
    } catch (err) {
      toast.error(
        apiErrorMessage(
          err,
          t(editName === null ? "folderCreateFailed" : "folderEditFailed"),
        ),
      );
      return false;
    }
  }

  async function deleteFolder(name: string): Promise<boolean> {
    const ok = await confirm({
      title: t("deleteFolderConfirm", { name }),
      confirmLabel: t("delete"),
      cancelLabel: t("cancel"),
    });
    if (!ok) return false;
    try {
      await client.deleteFolder(name);
      toast.success(t("folderDeleteSuccess"));
      await load();
      return true;
    } catch (err) {
      toast.error(apiErrorMessage(err, t("folderDeleteFailed")));
      return false;
    }
  }

  async function exportAll() {
    try {
      const data = await client.export();
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "termix-snippets.json";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      toast.success(t("exportSuccess"));
    } catch (err) {
      toast.error(apiErrorMessage(err, t("exportFailed")));
    }
  }

  async function importFile(file: File, overwrite: boolean) {
    let parsed: { snippets?: unknown; folders?: unknown };
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      toast.error(t("importInvalidFile"));
      return;
    }
    if (
      !parsed ||
      typeof parsed !== "object" ||
      (!Array.isArray(parsed.snippets) && !Array.isArray(parsed.folders))
    ) {
      toast.error(t("importInvalidFile"));
      return;
    }
    try {
      const result = (await client.bulkImport({
        snippets: Array.isArray(parsed.snippets) ? parsed.snippets : [],
        folders: Array.isArray(parsed.folders) ? parsed.folders : [],
        overwrite,
      })) as {
        snippetsImported?: number;
        snippetsUpdated?: number;
        snippetsSkipped?: number;
      };
      toast.success(
        t("importSuccess", {
          imported: result.snippetsImported ?? 0,
          updated: result.snippetsUpdated ?? 0,
          skipped: result.snippetsSkipped ?? 0,
        }),
      );
      await load();
    } catch (err) {
      toast.error(apiErrorMessage(err, t("importFailed")));
    }
  }

  return {
    client,
    snippets,
    folders,
    folderNames,
    loading,
    load,
    saveSnippet,
    deleteSnippet,
    moveSnippet,
    shiftSnippet,
    placeSnippet,
    copySnippet,
    saveFolder,
    deleteFolder,
    exportAll,
    importFile,
  };
}
