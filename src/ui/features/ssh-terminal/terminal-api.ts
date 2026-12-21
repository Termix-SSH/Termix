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

export function subscribeCommandHistory(hostId: number, listener: () => void) {
  const key = String(hostId);
  historyChanges.addEventListener(key, listener);
  return () => historyChanges.removeEventListener(key, listener);
}

export async function saveCommandToHistory(
  api: PluginApiClient,
  hostId: number,
  command: string,
): Promise<void> {
  await api.post("/command-history", { hostId, command });
  historyChanges.dispatchEvent(new Event(String(hostId)));
}

export async function getCommandHistory(
  api: PluginApiClient,
  hostId: number,
): Promise<string[]> {
  const { data } = await api.get<string[]>(`/command-history/${hostId}`);
  return Array.isArray(data) ? data : [];
}

export async function deleteCommandFromHistory(
  api: PluginApiClient,
  hostId: number,
  command: string,
): Promise<void> {
  await api.post("/command-history/delete", { hostId, command });
  historyChanges.dispatchEvent(new Event(String(hostId)));
}

export async function clearCommandHistory(
  api: PluginApiClient,
  hostId: number,
): Promise<void> {
  await api.delete(`/command-history/${hostId}`);
  historyChanges.dispatchEvent(new Event(String(hostId)));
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
