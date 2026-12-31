import type { KeybindingAction } from "@/app-api";

/** Stored as action.type of saved key bindings, so it never changes. */
export const OPEN_WORKSPACE_ACTION = "openWorkspace";

export const workspaceIdOf = (action: KeybindingAction): string =>
  typeof action.workspaceId === "string" ? action.workspaceId : "";

export const validateOpenWorkspace = (
  action: KeybindingAction,
): string | null =>
  /^\d+$/.test(workspaceIdOf(action)) ? null : "keybindings.required";
