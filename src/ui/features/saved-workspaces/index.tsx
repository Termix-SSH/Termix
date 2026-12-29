import { useSyncExternalStore } from "react";
import type { PaletteItem, TermixApp } from "@/app-api";
import { BookmarkIcon } from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import { OPEN_START_WORKSPACE } from "@/shell/controller/start-page";
import { TABS_MENU_SLOT } from "@/shell/tabs-menu-slot";
import { workspaceStartPage } from "@/types/saved-workspaces/payload";
import { createWorkspaceActions } from "./actions";
import { OpenWorkspaceEditor, OpenWorkspaceSummary } from "./keybinding";
import {
  OPEN_WORKSPACE_ACTION,
  validateOpenWorkspace,
  workspaceIdOf,
} from "./open-workspace-binding";

const WorkspacesDialog = lazyPart(() =>
  import("./WorkspacesDialog").then((m) => m.WorkspacesDialog),
);

const SHOW_ACTION = "saved-workspaces.show";

export function activate(app: TermixApp): void {
  const actions = createWorkspaceActions(app);
  const list = async () =>
    (await app.hasPermission("use")) ? actions.list().catch(() => []) : [];

  function Overlay() {
    const open = useSyncExternalStore(actions.subscribe, actions.isDialogOpen);
    return open ? <WorkspacesDialog actions={actions} /> : null;
  }
  app.registerSlotContribution("shell.overlay", {
    actionId: "saved-workspaces.overlay",
    titleKey: "title",
    kind: "component",
    component: Overlay,
  });

  app.registerAction(SHOW_ACTION, () => actions.showDialog(true), {
    permission: "use",
  });
  app.registerSlotContribution(TABS_MENU_SLOT, {
    actionId: SHOW_ACTION,
    titleKey: "title",
    icon: BookmarkIcon,
  });

  let allowed = false;
  void app.hasPermission("use").then((may) => {
    allowed = may;
  });
  app.registerPaletteEntry({
    id: "saved-workspaces.show",
    titleKey: "title",
    scope: "global",
    icon: BookmarkIcon,
    when: () => allowed,
    run: () => actions.showDialog(true),
  });
  app.registerPaletteGroup({
    id: "saved-workspaces",
    titleKey: "title",
    order: 5,
    load: async (): Promise<PaletteItem[]> =>
      (await list()).map((workspace) => ({
        id: String(workspace.id),
        title: workspace.name,
        description: app.t("tabCount", { count: workspace.tabCount }),
        icon: BookmarkIcon,
        keywords: [app.t("workspace")],
        hint: app.t("open"),
        run: () => void actions.open(workspace.id),
      })),
  });

  app.registerKeybindingAction({
    id: OPEN_WORKSPACE_ACTION,
    titleKey: "keybindings.open",
    scope: "global",
    editor: OpenWorkspaceEditor,
    summary: OpenWorkspaceSummary,
    validate: validateOpenWorkspace,
    run: (action) => void actions.open(Number(workspaceIdOf(action))),
  });
  app.registerKeybindingAction({
    id: "showWorkspaces",
    titleKey: "keybindings.show",
    scope: "global",
    run: () => actions.showDialog(true),
  });

  // Settings > Layout > Open to.
  app.registerExtension("layout.startPages", {
    id: "saved-workspaces",
    load: async () =>
      (await list()).flatMap(({ syncId, name }) =>
        syncId
          ? [
              {
                value: workspaceStartPage(syncId),
                label: app.t("startPage", { name }),
              },
            ]
          : [],
      ),
  });
  app.registerAction(OPEN_START_WORKSPACE, (syncId: string) =>
    actions.openBySyncId(syncId),
  );
}
