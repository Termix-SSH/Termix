import { useEffect, useState } from "react";
import {
  usePluginApi,
  useTranslation,
  type KeybindingAction,
  type KeybindingActionEditorProps,
} from "@/app-api";
import { Select } from "@/components/select";
import type { SavedWorkspaceSummary } from "@/types/saved-workspaces/payload";
import { OPEN_WORKSPACE_ACTION, workspaceIdOf } from "./open-workspace-binding";

/** The saved workspaces, or null until they came back. */
function useWorkspaceList(): SavedWorkspaceSummary[] | null {
  const api = usePluginApi();
  const [list, setList] = useState<SavedWorkspaceSummary[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    void api
      .get<SavedWorkspaceSummary[]>("/")
      .then(({ data }) => data ?? [])
      .catch(() => [])
      .then((next) => {
        if (!cancelled) setList(next);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);
  return list;
}

const matches = (action: KeybindingAction) => (entry: SavedWorkspaceSummary) =>
  String(entry.id) === workspaceIdOf(action);

/** Picks the workspace an "Open workspace" binding opens. */
export function OpenWorkspaceEditor({
  action,
  onChange,
}: KeybindingActionEditorProps) {
  const { t } = useTranslation();
  const list = useWorkspaceList();
  return (
    <div className="flex flex-col gap-1">
      <label className="text-small text-fg-dim">{t("workspace")}</label>
      <Select
        aria-label={t("workspace")}
        value={workspaceIdOf(action)}
        onChange={(event) =>
          onChange({
            type: OPEN_WORKSPACE_ACTION,
            workspaceId: event.target.value || undefined,
          })
        }
      >
        <option value="">{t("keybindings.pick")}</option>
        {(list ?? []).map((workspace) => (
          <option key={workspace.id} value={String(workspace.id)}>
            {workspace.name}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** The bound workspace's name, or a warning once it is gone. */
export function OpenWorkspaceSummary({ action }: KeybindingActionEditorProps) {
  const { t } = useTranslation();
  const list = useWorkspaceList();
  if (!list) return null;
  const found = list.find(matches(action));
  if (found) return <span>({found.name})</span>;
  return <span className="text-error">({t("keybindings.missing")})</span>;
}
