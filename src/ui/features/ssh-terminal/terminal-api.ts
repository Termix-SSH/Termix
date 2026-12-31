import type { PluginApiClient } from "@/app-api";
import {
  normalizeTouchInputSettings,
  type TouchInputSettings,
} from "../../../types/ssh-terminal/touch-input-settings";
import {
  readHostTerminalSettings,
  readUserSettings,
  resolveTerminalSettings,
  type TerminalUserSettings,
} from "../../../types/ssh-terminal/terminal-settings";

/** Calls to this plugin's own routes under /plugin-api/ssh-terminal/. */

export interface TerminalClientSettings {
  sessionTimeoutMinutes: number;
  sessionPersistence: boolean;
  commandHistoryEnabled: boolean;
  touchInput: TouchInputSettings;
  user: TerminalUserSettings;
}

export async function getClientSettings(
  api: PluginApiClient,
): Promise<TerminalClientSettings> {
  const { data } = await api.get<TerminalClientSettings>("/client-settings");
  return {
    ...data,
    touchInput: normalizeTouchInputSettings(data?.touchInput),
    user: readUserSettings(data?.user as unknown as Record<string, unknown>),
  };
}

/** The user's default terminal look, for a terminal without a host. */
export async function getDefaultAppearance(api: PluginApiClient) {
  const { data } = await api.get<Record<string, unknown>>(
    "/default-appearance",
  );
  return resolveTerminalSettings(readHostTerminalSettings(data));
}

const historyChanges = new EventTarget();

function historyChanged(kind: "saved" | "deleted"): void {
  historyChanges.dispatchEvent(new Event(kind));
}

/** Called when this browser saved a command, deleted some, or both. */
export function subscribeCommandHistory(
  listener: () => void,
  kinds: readonly ("saved" | "deleted")[] = ["saved", "deleted"],
): () => void {
  for (const kind of kinds) historyChanges.addEventListener(kind, listener);
  return () => {
    for (const kind of kinds) {
      historyChanges.removeEventListener(kind, listener);
    }
  };
}

/** Whether the server kept it. It skips secrets and lines after a space. */
export async function saveCommandToHistory(
  api: PluginApiClient,
  hostId: number,
  command: string,
): Promise<boolean> {
  const { data } = await api.post<{ saved?: boolean }>("/command-history", {
    hostId,
    command,
  });
  if (data?.saved === false) return false;
  historyChanged("saved");
  return true;
}

/** One host's commands, for autocomplete. */
export async function getCommandHistory(
  api: PluginApiClient,
  hostId: number,
): Promise<string[]> {
  const { data } = await api.get<string[]>(`/command-history/${hostId}`);
  return Array.isArray(data) ? data : [];
}

export interface HistoryFilter {
  text?: string;
  hostId?: number;
  since?: string;
  until?: string;
}

export interface HistoryEntry {
  id: number;
  hostId: number;
  command: string;
  executedAt: string;
}

export interface HistoryPage {
  entries: HistoryEntry[];
  next: number | null;
  /** Saved entries that match, only on the first page. */
  total?: number;
}

export async function searchCommandHistory(
  api: PluginApiClient,
  filter: HistoryFilter,
  before?: number,
): Promise<HistoryPage> {
  const { data } = await api.get<HistoryPage>("/command-history", {
    params: { ...filter, before },
  });
  return data;
}

export async function deleteCommandFromHistory(
  api: PluginApiClient,
  hostId: number,
  command: string,
): Promise<void> {
  await api.post("/command-history/delete", { hostId, command });
  historyChanged("deleted");
}

export async function deleteMatchingHistory(
  api: PluginApiClient,
  filter: HistoryFilter,
): Promise<number> {
  const { data } = await api.post<{ deleted: number }>(
    "/command-history/delete-matching",
    filter,
  );
  historyChanged("deleted");
  return data.deleted;
}

/** How many old entries look like secrets. 0 once the user answered. */
export async function countHistorySecrets(
  api: PluginApiClient,
): Promise<number> {
  const { data } = await api.get<{ count?: number }>(
    "/command-history/secrets",
  );
  return data?.count ?? 0;
}

export async function cleanHistorySecrets(
  api: PluginApiClient,
  action: "delete" | "keep",
): Promise<number> {
  const { data } = await api.post<{ deleted: number }>(
    "/command-history/secrets",
    { action },
  );
  if (data.deleted > 0) historyChanged("deleted");
  return data.deleted;
}

/** A host-scope setting of this plugin, as the host payload carries it. */
export function hostSetting(
  host: object | null | undefined,
  key: string,
  fallback: boolean,
): boolean {
  const settings = (
    host as { pluginSettings?: Record<string, Record<string, unknown>> } | null
  )?.pluginSettings;
  const value = settings?.["ssh-terminal"]?.[key];
  return typeof value === "boolean" ? value : fallback;
}
