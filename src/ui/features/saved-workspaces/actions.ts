import { toast } from "sonner";
import type { TermixApp } from "@/app-api";
import { createListeners } from "@/lib/listeners";
import { anyErrorMessage, apiErrorMessage } from "@/lib/error-message";
import { captureWorkspace, openWorkspace } from "@/registry/shell-bridge";
import type {
  SavedWorkspacePayload,
  SavedWorkspaceSummary,
} from "@/types/saved-workspaces/payload";

type SavedWorkspace = SavedWorkspaceSummary & {
  payload: SavedWorkspacePayload;
};

/** The left out tabs stay readable for a while. */
const NOTE_MS = 10_000;

/** What the dialog, the palette, keys and the start page share. */
export function createWorkspaceActions(app: Pick<TermixApp, "api" | "t">) {
  const { api, t } = app;
  let dialogOpen = false;
  const listeners = createListeners();

  const showDialog = (open: boolean) => {
    dialogOpen = open;
    listeners.emit();
  };

  const list = async () =>
    (await api.get<SavedWorkspaceSummary[]>("/")).data ?? [];

  /** Opens one. False when it did not open. */
  const open = async (id: number, replace = true): Promise<boolean> => {
    try {
      const { data } = await api.get<SavedWorkspace>(`/${id}`);
      const opened = await openWorkspace(data.payload, {
        name: data.name,
        replace,
      });
      if (!opened) return false;
      if (opened.skipped.length > 0) {
        toast.warning(t("openedWithout", { name: data.name }), {
          description: t("openedWithoutWhy", {
            names: opened.skipped.join(", "),
          }),
          duration: NOTE_MS,
        });
      }
      return true;
    } catch (error) {
      toast.error(apiErrorMessage(error, t("openFailed")));
      return false;
    }
  };

  const openBySyncId = async (syncId: string) => {
    const found = (await list().catch(() => [])).find(
      (workspace) => workspace.syncId === syncId,
    );
    if (found) await open(found.id);
  };

  /** Saves what is open now, under a new name or over an old one. */
  const saveOpenTabs = async (
    target: { name: string } | { id: number },
  ): Promise<void> => {
    const captured = await captureWorkspace();
    if (!captured || captured.payload.tabs.length === 0) {
      throw new Error(t("nothingOpen"));
    }
    try {
      if ("id" in target) {
        await api.put(`/${target.id}`, { payload: captured.payload });
      } else {
        await api.post("/", { ...target, payload: captured.payload });
      }
    } catch (error) {
      throw new Error(anyErrorMessage(error, t("saveFailed")), {
        cause: error,
      });
    }
    if (captured.skipped.length > 0) {
      toast.warning(t("savedWithout"), {
        description: t("savedWithoutWhy", {
          names: captured.skipped.join(", "),
        }),
        duration: NOTE_MS,
      });
    } else {
      toast.success(t("saved"));
    }
  };

  return {
    list,
    open,
    openBySyncId,
    saveOpenTabs,
    rename: (id: number, name: string) => api.put(`/${id}`, { name }),
    remove: (id: number) => api.delete(`/${id}`),
    reorder: (ids: number[]) =>
      api.put("/order", {
        positions: ids.map((id, sortOrder) => ({ id, sortOrder })),
      }),
    showDialog,
    subscribe: listeners.subscribe,
    isDialogOpen: () => dialogOpen,
  };
}

export type WorkspaceActions = ReturnType<typeof createWorkspaceActions>;
