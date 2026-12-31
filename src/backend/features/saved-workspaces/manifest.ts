import type { PluginManifest } from "../../plugins/manifest.js";

/**
 * Not the old Workspaces plugin's id: that one still installs and keeps its
 * own table, so the two never write the same rows.
 */
export const manifest: PluginManifest = {
  id: "saved-workspaces",
  name: "Saved Workspaces",
  version: "1.0.0",
  description:
    "Save the tabs and splits you have open under a name and open them again.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/guide/workspaces",
  category: "Productivity",
  icon: "Bookmark",
  engine: {
    termix: ">=27.1.0-0",
    api: "^2.0.0",
  },
  capabilities: ["db:own", "kv:own", "network:serve", "events:core"],
  platforms: ["linux", "win32", "darwin"],
  sandbox: {
    events: ["user.data_wiped"],
  },
  contributes: {
    permissions: [
      {
        name: "use",
        titleKey: "permissions.use.title",
        descriptionKey: "permissions.use.description",
        defaultRoles: ["admin", "user"],
      },
    ],
    syncEntities: ["savedWorkspaces"],
    keybindingActions: [
      {
        id: "openWorkspace",
        params: {
          workspaceId: {
            type: "string",
            pattern: "^[0-9]+$",
            maxLength: 20,
            syncEntity: "savedWorkspaces",
          },
        },
      },
      { id: "showWorkspaces" },
    ],
  },
};
