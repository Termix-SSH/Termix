import {
  requireHost,
  type TranslateFn,
  type SettingsScope,
  type SettingsState,
  type HostStatusInfo,
  type CurrentUser,
  type ToastApi,
  type PluginCoreApi,
  type CustomKeybinding,
  type KeybindingAction,
  type ActivityTargetInfo,
} from "./bridge.js";
import type { PluginHostRecord } from "./hosts.js";
import type { ShellController, TabsApi } from "./shell.js";
import type { KeybindingRunContext } from "./palette-and-keys.js";
import type { PluginApiClient } from "./app.js";
import type {
  SlotContribution,
  CompanionInfo,
  ExtensionContribution,
} from "./views.js";
import type { HostActionContribution } from "./contributions.js";
import type { ComponentType } from "react";

/** The id of the plugin that registered the component being rendered. */
export function usePluginId(): string {
  return requireHost().usePluginId();
}

/**
 * Translation bound to this plugin's namespace. Keys the plugin does not
 * define fall back to core's shared strings (common.*, hosts.*).
 */
export function useTranslation(): { t: TranslateFn; language: string } {
  const bridge = requireHost();
  return bridge.useTranslation(bridge.usePluginId());
}

/**
 * Whether the current user holds a permission. A short name resolves to this
 * plugin's own namespace, a dotted id is taken as given. UI only: the backend
 * route checks again.
 */
export function usePermission(permission: string): boolean {
  const bridge = requireHost();
  return bridge.usePermission(bridge.usePluginId(), permission);
}

export function useSettings(
  scope: SettingsScope,
  hostId?: number | string,
): SettingsState {
  const bridge = requireHost();
  return bridge.useSettings(bridge.usePluginId(), scope, hostId);
}

export function useHost(
  hostId: string | number | undefined,
): PluginHostRecord | null {
  return requireHost().useHost(hostId);
}

export function useHosts(): { hosts: PluginHostRecord[]; loaded: boolean } {
  return requireHost().useHosts();
}

/**
 * Core's status for one host, kept current by the shell's own polling. Null
 * outside the app shell (a standalone window) and for hosts with status
 * checks off.
 */
export function useHostStatus(
  hostId: number | undefined,
): HostStatusInfo | null {
  return requireHost().useHostStatus(hostId);
}

export function useCurrentUser(): CurrentUser | null {
  return requireHost().useCurrentUser();
}

/**
 * The live shell, for a layout. Null outside the signed-in app. Needs plugin
 * API 1.4. In a plugin frame (API 2.7) it is read only: tabs, splits, the
 * user and mobile or not; tabs.setActive works right after the person used
 * the frame.
 */
export function useShell(): ShellController | null {
  return requireHost().useShell();
}

export function useToast(): ToastApi {
  return requireHost().toast;
}

export function logActivity(
  type: string,
  hostId: number,
  hostName: string,
): Promise<void> {
  return requireHost().core.logActivity(type, hostId, hostName);
}

/** Tells the shell hosts were added or changed, so its lists reload. */
export function notifyHostsChanged(): void {
  requireHost().core.notifyHostsChanged();
}

export function getHostPassword(
  hostId: number,
  field: "password" | "sudoPassword",
): Promise<string | null> {
  return requireHost().core.getHostPassword(hostId, field);
}

export function patchOpenTab(
  instanceId: string,
  updates: Parameters<PluginCoreApi["patchOpenTab"]>[1],
): Promise<void> {
  return requireHost().core.patchOpenTab(instanceId, updates);
}

export function getCustomKeybindings(): Promise<CustomKeybinding[]> {
  return requireHost().core.getCustomKeybindings();
}

export function runKeybindingAction(
  action: KeybindingAction,
  context?: KeybindingRunContext,
): boolean {
  return requireHost().core.runKeybindingAction(action, context);
}

export function getClientPreference(name: string): string | undefined {
  return requireHost().core.getClientPreference(name);
}

export function setClientPreference(name: string, value: string): void {
  requireHost().core.setClientPreference(name, value);
}

export function usePluginApi(): PluginApiClient {
  const bridge = requireHost();
  return bridge.getApi(bridge.usePluginId());
}

/**
 * This plugin's client for a resolved connection origin: "remote" reaches the
 * desktop app's connected remote server, anything else is usePluginApi's.
 */
export function usePluginApiFor(origin: unknown): PluginApiClient {
  const bridge = requireHost();
  return bridge.getApiFor(bridge.usePluginId(), origin);
}

/**
 * This plugin's Appearance area: the preset it declared in
 * contributes.uiPresets for the user's level, with the user's changes on top.
 * `set` saves one change; null clears it back to the preset.
 */
export function usePluginUiPreferences<
  T extends Record<string, unknown> = Record<string, unknown>,
>(): {
  values: T;
  set: <K extends keyof T & string>(key: K, value: T[K] | null) => void;
} {
  const bridge = requireHost();
  return bridge.usePluginUiPreferences(bridge.usePluginId()) as never;
}

type PanelGridSize = "auto" | "1" | "2" | "3" | "4" | "5" | "6";
const PANEL_GRID_SIZES: readonly string[] = [
  "auto",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
];

/**
 * Grid or list, row density and cards per row for one of this plugin's
 * views, kept in its Appearance area as `<prefix>viewMode`, `<prefix>density`
 * and `<prefix>columns`. Declare those keys in contributes.uiPresets so each
 * preset level can pick a default. Hand columns to ViewToggle and DataView.
 */
export function usePluginPanelView(prefix = ""): {
  view: "grid" | "list";
  density: "comfortable" | "compact";
  compact: boolean;
  columns: PanelGridSize;
  setView: (view: "grid" | "list") => void;
  setDensity: (density: "comfortable" | "compact") => void;
  setColumns: (columns: PanelGridSize) => void;
} {
  const { values, set } = usePluginUiPreferences();
  const view = values[`${prefix}viewMode`] === "list" ? "list" : "grid";
  const density =
    values[`${prefix}density`] === "compact" ? "compact" : "comfortable";
  const saved = values[`${prefix}columns`];
  const columns =
    typeof saved === "string" && PANEL_GRID_SIZES.includes(saved)
      ? (saved as PanelGridSize)
      : "auto";
  return {
    view,
    density,
    compact: density === "compact",
    columns,
    setView: (next) => set(`${prefix}viewMode`, next),
    setDensity: (next) => set(`${prefix}density`, next),
    setColumns: (next) => set(`${prefix}columns`, next),
  };
}

export function useTabs(): TabsApi {
  return requireHost().useTabs();
}

export function useSlotContributions(
  slotId: string,
  context?: Record<string, unknown>,
): SlotContribution[] {
  return requireHost().useSlotContributions(slotId, context);
}

/**
 * Every host action any running plugin (and core) registered with
 * registerHostAction, for a plugin that offers a picker over "what can I do
 * with this host" without knowing which plugin provides each one - a quick
 * connect widget, say. Reactive: it re-renders as plugins enable and disable.
 */
export function useHostActions(): HostActionContribution[] {
  return requireHost().useHostActions();
}

/**
 * Every panel that can open beside a tab of this type, for a settings screen
 * that lets the user hide or reorder them. Reactive.
 */
export function useCompanions(tabType: string): CompanionInfo[] {
  return requireHost().useCompanions(tabType);
}

/**
 * Recent-activity types every registered tab claims (registerTab's
 * activityTypes), core's and plugins'. For a filter that lists what a user
 * can pick, without knowing which plugin owns each activity type.
 */
export function useActivityTypes(): string[] {
  return requireHost().useActivityTypes();
}

/**
 * What a recent-activity entry of this type opens and how it is labelled -
 * the tab type claiming it through registerTab's activityTypes, core's or a
 * plugin's. undefined for a type nothing claims (its plugin is gone).
 */
export function activityTarget(type: string): ActivityTargetInfo | undefined {
  return requireHost().activityTarget(type);
}

/**
 * Every item any running plugin added to `pointId` with registerExtension.
 * Reactive: it re-renders as plugins enable and disable. In a frame (API
 * 2.7), other plugins' components are placeholders Termix draws over, for a
 * point under your plugin id or listed in manifest `uses`.
 */
export function useExtensions<T extends ExtensionContribution>(
  pointId: string,
): T[] {
  return requireHost().useExtensions(pointId) as T[];
}

/** A single item added to `pointId`, by id, or undefined if none. */
export function getExtension<T extends ExtensionContribution>(
  pointId: string,
  id: string,
): T | undefined {
  return requireHost().getExtension(pointId, id) as T | undefined;
}

/**
 * The component another plugin registered under `id` with
 * app.registerComponent, or undefined while that plugin is off. In a frame
 * (API 2.7) it is a placeholder Termix draws over; list the id in manifest
 * `uses`.
 */
export function usePluginComponent(
  id: string,
): ComponentType<Record<string, unknown>> | undefined {
  return requireHost().usePluginComponent(id);
}

/**
 * Runs an action another plugin registered, from anywhere in a plugin's code.
 * Resolves undefined when nobody registered it, so an optional dependency
 * that is switched off reads as "nothing there".
 */
export function invokeAction(id: string, ...args: unknown[]): Promise<unknown> {
  return requireHost().invokeAction(id, ...args);
}
