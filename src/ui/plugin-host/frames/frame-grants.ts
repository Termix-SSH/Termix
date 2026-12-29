import type { FrameConnection } from "@/plugin-host/frames/frame-connection-types";
import type { PluginSummary } from "@/api/plugins-api";
import { getPluginStoreState } from "@/registry/plugin-store";
import { getActionOwner, isActionPrivate } from "@/registry/action-registry";
import { hasUserActivation } from "./user-activation";
import { manifestUses } from "./foreign-policy";
import { tabHandleOwner } from "./tab-handle-owners";

export function summaryOf(pluginId: string): PluginSummary | undefined {
  return getPluginStoreState().records.get(pluginId)?.summary;
}

/** Actions a frame may run: its own, and the ones its manifest says it uses. */
export function mayInvokeAction(pluginId: string, actionId: string): boolean {
  if (typeof actionId !== "string") return false;
  if (isActionPrivate(actionId)) {
    return getActionOwner(actionId) === pluginId;
  }
  return (
    actionId.startsWith(`${pluginId}.`) ||
    manifestUses(pluginId).includes(actionId)
  );
}

// The frame reports its own pointer and key events, so those alone could be
// faked; the browser's user activation cannot.
export function recentlyUsed(connection: FrameConnection): boolean {
  return Date.now() - connection.lastInteraction < 5_000 && hasUserActivation();
}

export function hasCapability(pluginId: string, capability: string): boolean {
  return (summaryOf(pluginId)?.capabilities ?? []).includes(capability);
}

/** Other plugins' actions a plugin's backend may run, from its manifest. */
export function invokableBy(pluginId: string): string[] {
  if (!hasCapability(pluginId, "operations:invoke")) return [];
  const contributes = summaryOf(pluginId)?.contributes as {
    operations?: { invokes?: unknown };
  } | null;
  const list = contributes?.operations?.invokes;
  return Array.isArray(list)
    ? list.filter((entry): entry is string => typeof entry === "string")
    : [];
}

/** The handle calls a companion may make, and what each needs. */
const HANDLE_METHODS: Record<string, "terminal-input" | null> = {
  focus: null,
  fit: null,
  refresh: null,
  notifyResize: null,
  reconnect: null,
  reconnectIfDisconnected: null,
  isConnected: null,
  // The shell's folder, for a files panel that follows the terminal.
  getCwd: null,
  // Docks a panel the caller registered, like the share panel.
  openSidePanel: null,
  sendInput: "terminal-input",
  paste: "terminal-input",
};

/**
 * What another plugin's frame sees of a framed tab's handle: the calls a
 * companion may make, plus what sharing the session needs.
 */
export function handleForFrame(
  value: object,
  pluginId: string,
): object | undefined {
  const owner = tabHandleOwner(value);
  if (!owner || owner === pluginId) return undefined;
  const allowed: Record<string, unknown> = {};
  for (const [name, fn] of Object.entries(value)) {
    if (typeof fn !== "function") continue;
    if (name === "getShareTarget" || mayCallHandle(pluginId, name)) {
      allowed[name] = fn;
    }
  }
  return allowed;
}

export function mayCallHandle(pluginId: string, method: unknown): boolean {
  if (typeof method !== "string" || !Object.hasOwn(HANDLE_METHODS, method)) {
    return false;
  }
  if (HANDLE_METHODS[method] !== "terminal-input") return true;
  const uses = manifestUses(pluginId);
  return (
    uses.includes("terminal.sendToActive") ||
    uses.includes("terminal.sendToSession")
  );
}
