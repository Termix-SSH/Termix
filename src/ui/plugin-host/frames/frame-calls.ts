/**
 * Every call a plugin frame can make to the shell, each with what it needs.
 * handleCall checks `needs` before the call runs; `check` says in words what
 * the call looks at itself. What the calls take and answer is in
 * packages/plugin-sdk/bridge-contract.json.
 */

import type { FrameConnection } from "@/plugin-host/frames/frame-connection-types";
import { frameBaseUrl } from "@/plugin-host/frames/frame-url";
import { hostsChanged } from "@/lib/change-events";
import { isHttpUrl } from "@/lib/values";
import {
  hasCapability,
  mayInvokeAction,
  recentlyUsed,
  summaryOf,
} from "./frame-grants";
import { logEmptyRead, coreRequest } from "./frame-core-requests";
import { openDiagnostics } from "@/diagnostics/open-diagnostics";
import { toast } from "sonner";
import { onDeepLink } from "@/lib/deep-links";
import { copyToClipboard, readFromClipboard } from "@/lib/clipboard";
import i18n from "@/i18n/i18n";
import type { FrameInit } from "@/plugin-frame/protocol";
import { answersPending } from "./answer-pending";
import { knownPluginIds, noteMissingCall } from "@/registry/plugin-store";
import { shell, shellHost, tabsApi } from "@/registry/shell-bridge";
import { getTabType } from "@/registry/tab-registry";
import { toggleCompanion } from "@/registry/companion-registry";
import {
  hostActionsFor,
  listHostActions,
  runHostAction,
} from "@/registry/host-contributions";
import { invokeAction, isActionPrivate } from "@/registry/action-registry";
import { runKeybindingAction } from "@/registry/keybinding-registry";
import { patchOpenTab } from "@/api/open-tabs-api";
import { getSSHHosts } from "@/api/ssh-host-management-api";
import type { Tab } from "@/types/ui-types";
import {
  activateTab,
  frameStateFor,
  getSharedState,
  hostsFor,
} from "./frame-state";
import { frameToken, remoteFrameSocket } from "./frame-token";
import {
  remoteFrameRequest,
  type RemoteFrameRequest,
} from "./frame-remote-api";
import { resolveConnectionOrigin } from "@/api/connection-origin";
import { resolveRemoteHostId } from "@/api/remote-server-api";
import { remoteServerUrl } from "../desktop";
import {
  addDataWatch,
  removeDataWatch,
  removeDataWatches,
  runWatchAction,
} from "./data-watches";
import { readFrameStorage } from "./frame-storage";
import { setUiPreferenceFromFrame } from "./frame-ui-preferences";
import { requestStepUp } from "@/auth/step-up";
import { requestSettingsChange } from "../settings-request";
import { reloadShell, signOutShell } from "../session-control";
import {
  readCeremonyExtra,
  readCeremonyId,
  runPluginCeremony,
} from "./webauthn-bridge";
import {
  closeSerial,
  closeSerialFor,
  parseSerialOptions,
  requestSerialPort,
  writeSerial,
} from "./serial-bridge";
import { isGuestRuntime } from "../guest-runtime";
import {
  addForeignList,
  dropForeignConsumer,
  ensureForeignConsumer,
  focusForeignView,
  foreignAllowsAction,
  mountForeignView,
  removeForeignList,
} from "./foreign-views";

interface Needs {
  /** A signed in person: refused on a guest page. */
  account?: true;
  /** A capability the plugin declares. */
  capability?: string;
  /**
   * The person just used the frame. "recent" allows two minutes, for an
   * export that takes a while.
   */
  click?: "now" | "recent";
  /** What the call checks itself. */
  check?: string;
}

interface FrameCall {
  needs: Needs;
  /** Said instead of the usual text, or null to answer null. */
  refusal?: string | null;
  run: (connection: FrameConnection, args: unknown[]) => unknown;
}

const RECENT_CLICK_MS = 120_000;
const MAX_TOASTS_PER_MINUTE = 20;
const MAX_LINK_LISTENERS = 5;

const toastTimes = new Map<string, number[]>();

function allowToast(pluginId: string): boolean {
  const now = Date.now();
  const times = (toastTimes.get(pluginId) ?? []).filter(
    (time) => now - time < 60_000,
  );
  if (times.length >= MAX_TOASTS_PER_MINUTE) return false;
  times.push(now);
  toastTimes.set(pluginId, times);
  return true;
}

/**
 * The pictures and plain text on the clipboard. Other kinds, like HTML, can
 * hold more than the person copied and see, so they stay in the shell.
 */
async function readClipboardItems(): Promise<Record<string, Blob>[]> {
  const items: Record<string, Blob>[] = [];
  // Plain http has no async clipboard; hand over the text the fallback reads.
  if (typeof navigator.clipboard?.read !== "function") {
    const text = await readFromClipboard();
    return text
      ? [{ "text/plain": new Blob([text], { type: "text/plain" }) }]
      : [];
  }
  for (const item of await navigator.clipboard.read()) {
    const data: Record<string, Blob> = {};
    for (const type of item.types) {
      if (type === "text/plain" || type.startsWith("image/")) {
        data[type] = await item.getType(type);
      }
    }
    if (Object.keys(data).length > 0) items.push(data);
  }
  return items;
}

function findTab(tabId: string): { type?: string } | undefined {
  return getSharedState().tabs.find(
    (tab) =>
      tab.id === tabId || (tab as { instanceId?: string }).instanceId === tabId,
  ) as { type?: string } | undefined;
}

/** Plain data only; anything else in an options object is dropped. */
function plainOptions(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object") return undefined;
  try {
    return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

async function buildInit(connection: FrameConnection): Promise<FrameInit> {
  const { pluginId } = connection;
  const summary = summaryOf(pluginId);
  if (!summary) throw new Error("Plugin is not running");
  return {
    pluginId,
    role: connection.role,
    key: connection.key,
    baseUrl: frameBaseUrl(),
    assetVersion: summary.assetVersion ?? null,
    css: !!summary.css,
    manifest: {
      id: summary.id,
      name: summary.name,
      version: summary.version,
      icon: summary.icon,
      docs: summary.docs,
      dependencies: summary.dependencies,
      optionalDependencies: summary.optionalDependencies,
      contributes: summary.contributes ?? undefined,
      capabilities: summary.capabilities ?? [],
    },
    // A guest page has no session: its frames reach only public routes.
    token: isGuestRuntime() ? null : await frameToken(pluginId),
    language: i18n.language || "en",
    locales: summary.locales ?? [],
    pluginIds: knownPluginIds(),
    state: frameStateFor(pluginId),
    storage: readFrameStorage(pluginId),
    guest: isGuestRuntime(),
    props: connection.events.getProps?.(),
    devReads: import.meta.env.DEV,
  };
}

/** A tab a plugin may close or patch: one of its own tab types. */
function ownsTabType(pluginId: string, type: unknown): boolean {
  return typeof type === "string" && getTabType(type)?.pluginId === pluginId;
}

// Deep link listeners a frame added, ended when the frame goes.
const linkStops = new Map<string, Array<() => void>>();

/** Ends everything a frame's page held: it closed, or loaded again. */
export function releaseFrame(owner: string): void {
  removeDataWatches(owner);
  dropForeignConsumer(owner);
  closeSerialFor(owner);
  for (const stop of linkStops.get(owner) ?? []) stop();
  linkStops.delete(owner);
}

/** What a frame's page needs to place other plugins' parts. */
function foreignRef(connection: FrameConnection) {
  return {
    owner: connection.owner,
    pluginId: connection.pluginId,
    iframe: connection.iframe,
    emit: (name: string, data: unknown) => connection.port?.emit(name, data),
  };
}

const optionalText = (value: unknown, max: number) =>
  typeof value === "string" ? value.slice(0, max) : undefined;

/** The host an argument names, which must be one the person has. */
function hostFor(id: unknown) {
  const host = shellHost(String(id));
  if (!host) throw new Error("No such host");
  return host;
}

/** Which plugin a frame asked the report for; null is the whole app. */
function reportFor(asked: unknown, own: string): string | undefined {
  if (asked === null) return undefined;
  return typeof asked === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(asked)
    ? asked
    : own;
}

function declaresKeybinding(pluginId: string, type: unknown): boolean {
  const contributes = summaryOf(pluginId)?.contributes as {
    keybindingActions?: { id?: string }[];
  } | null;
  return (contributes?.keybindingActions ?? []).some(
    (entry) => entry?.id === type,
  );
}

/** How a frame starts, and what it reads from its plugin's own server side. */
const OWN_CALLS: Record<string, FrameCall> = {
  init: { needs: {}, run: (connection) => buildInit(connection) },
  devRead: {
    needs: { check: "logs in dev builds only" },
    run: ({ pluginId }, args) => {
      if (import.meta.env.DEV) logEmptyRead(pluginId, args[0], args[1]);
    },
  },
  token: {
    needs: { account: true },
    refusal: null,
    run: ({ pluginId }) => frameToken(pluginId),
  },
  "ws.remote": {
    needs: { account: true },
    refusal: null,
    run: ({ pluginId }, [path]) => {
      if (typeof path !== "string") throw new Error("Bad socket path");
      return remoteFrameSocket(pluginId, path);
    },
  },
  "api.remote": {
    needs: { account: true },
    run: ({ pluginId }, [request]) =>
      remoteFrameRequest(pluginId, request as RemoteFrameRequest),
  },
  "desktop.connectionOrigin": {
    needs: {},
    run: () => resolveConnectionOrigin({}),
  },
  "desktop.remoteServerUrl": {
    needs: { account: true },
    refusal: null,
    run: () => remoteServerUrl(),
  },
  "desktop.remoteHostId": {
    needs: { account: true, capability: "hosts:read" },
    refusal: null,
    run: (_connection, [syncId]) =>
      typeof syncId === "string" ? resolveRemoteHostId(syncId) : null,
  },
  http: {
    needs: { check: "frame-core-rules.json" },
    run: (connection, [request]) => coreRequest(connection, request),
  },
  "uiPreferences.set": {
    needs: {},
    run: ({ pluginId }, [name, value]) => {
      if (typeof name !== "string") throw new Error("Bad preference");
      setUiPreferenceFromFrame(pluginId, name, value);
    },
  },
};

/** Other plugins' values and parts inside a frame. */
const PART_CALLS: Record<string, FrameCall> = {
  "dataSlot.watch": {
    needs: { check: "a slot the plugin declared" },
    run: (connection, [id, watch]) =>
      addDataWatch(
        connection.owner,
        connection.pluginId,
        id,
        watch,
        (hostId) =>
          getSharedState().shellHosts.find(
            (host) => String(host.id) === String(hostId),
          ),
        (values) => connection.port?.emit("dataSlot", { id, values }),
      ),
  },
  "dataSlot.unwatch": {
    needs: { check: "a row the frame watches" },
    run: ({ owner }, [id]) => removeDataWatch(owner, id),
  },
  "dataSlot.action": {
    needs: { check: "an action in a value the frame was sent" },
    run: ({ owner }, [id, actionId]) => runWatchAction(owner, id, actionId),
  },
  "foreign.list": {
    needs: { check: "its own slot or point, or one in its manifest uses" },
    run: (connection, [listId, kind, id, context]) =>
      addForeignList(foreignRef(connection), listId, kind, id, context),
  },
  "foreign.unlist": {
    needs: { check: "a list the frame made" },
    run: ({ owner }, [listId]) => removeForeignList(owner, listId),
  },
  "foreign.mount": {
    needs: { check: "a part of a list the frame made, or a granted page" },
    run: (connection, [part]) => {
      ensureForeignConsumer(foreignRef(connection));
      return mountForeignView(connection.owner, part);
    },
  },
  "foreign.focus": {
    needs: { check: "a part the frame placed" },
    run: ({ owner }, [id, edge]) => focusForeignView(owner, id, edge),
  },
  invokeAction: {
    needs: {
      check: "its own action, one in its manifest uses or in a listed slot",
    },
    run: ({ pluginId, owner }, [action, ...rest]) => {
      const id = String(action);
      const listed = !isActionPrivate(id) && foreignAllowsAction(owner, action);
      if (!mayInvokeAction(pluginId, id) && !listed) {
        throw new Error(
          `${id} is not one of this plugin's actions or in its manifest uses`,
        );
      }
      return invokeAction(id, ...rest);
    },
  },
  "keybinding.run": {
    needs: { check: "a shortcut action in its manifest" },
    run: ({ pluginId }, [action, context]) => {
      const type = (action as { type?: unknown } | null)?.type;
      if (!declaresKeybinding(pluginId, type)) {
        throw new Error("Not this plugin's keybinding action");
      }
      return runKeybindingAction(action as never, context as never);
    },
  },
};

/** What the shell shows, saves or hands over for the person. */
const PERSON_CALLS: Record<string, FrameCall> = {
  toast: {
    needs: { check: `${MAX_TOASTS_PER_MINUTE} a minute` },
    run: ({ pluginId }, [kind, message]) => {
      if (!allowToast(pluginId) || typeof message !== "string") return;
      const text = message.slice(0, 500);
      if (kind === "success") toast.success(text);
      else if (kind === "error") toast.error(text);
      else if (kind === "warning") toast.warning(text);
      else toast.info(text);
    },
  },
  confirm: {
    needs: {},
    run: (_connection, args) => {
      const options = (args[0] ?? {}) as Record<string, unknown>;
      return shell.confirm({
        title: String(options.title ?? "").slice(0, 300),
        description: optionalText(options.description, 2000),
        confirmLabel: optionalText(options.confirmLabel, 60),
        cancelLabel: optionalText(options.cancelLabel, 60),
        destructive: options.destructive !== false,
      });
    },
  },
  stepUp: { needs: { click: "now" }, run: () => requestStepUp() },
  // The shell draws what changes and saves it with the person's own session.
  "settings.request": {
    needs: { account: true, click: "now" },
    run: ({ pluginId }, [request]) =>
      requestSettingsChange(pluginId, plainOptions(request)),
  },
  openUrl: {
    needs: { click: "now", check: "a web link" },
    run: (_connection, [url]) => {
      if (!isHttpUrl(url)) throw new Error("Only web links can be opened");
      window.open(url, "_blank", "noopener,noreferrer");
    },
  },
  download: {
    needs: { click: "recent" },
    run: (_connection, [blob, name]) => {
      if (!(blob instanceof Blob)) throw new Error("Not a file");
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.download = String(name ?? "download").slice(0, 200);
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(href), 30_000);
    },
  },
  "download.url": {
    needs: { click: "recent", check: "a route of its own plugin" },
    run: async ({ pluginId }, [path, name]) => {
      const { startPluginDownload } = await import("./download-link");
      return startPluginDownload(pluginId, path, name);
    },
  },
  "clipboard.write": {
    needs: { click: "now" },
    run: async (_connection, [text]) => {
      if (!(await copyToClipboard(String(text ?? "")))) {
        throw new Error("Clipboard not available");
      }
    },
  },
  "clipboard.read": { needs: { click: "now" }, run: () => readFromClipboard() },
  "clipboard.readItems": {
    needs: { click: "now" },
    run: () => readClipboardItems(),
  },
  // Takes over the window, so only right after a click in the frame.
  "diagnostics.open": {
    needs: { click: "now" },
    refusal: "Opening the report needs a click in the frame",
    run: ({ pluginId }, [asked]) => {
      const id = ((asked ?? {}) as { pluginId?: unknown }).pluginId;
      openDiagnostics({ pluginId: reportFor(id, pluginId) });
    },
  },
  "deepLinks.listen": {
    needs: { check: `${MAX_LINK_LISTENERS} listeners a frame` },
    run: ({ owner }, [listener]) => {
      if (typeof listener !== "function") {
        throw new Error("Bad deep link listener");
      }
      const list = linkStops.get(owner) ?? [];
      if (list.length >= MAX_LINK_LISTENERS) {
        throw new Error("Too many deep link listeners");
      }
      list.push(
        onDeepLink((link) => listener({ url: link.url, source: link.source })),
      );
      linkStops.set(owner, list);
    },
  },
};

/** The session, security keys and serial ports. */
const GUARDED_CALLS: Record<string, FrameCall> = {
  "session.signOut": {
    needs: { capability: "auth:policy" },
    refusal: "This plugin may not end the session",
    run: () => signOutShell(),
  },
  "session.reload": {
    needs: { capability: "auth:policy" },
    refusal: "This plugin may not end the session",
    run: () => reloadShell(),
  },
  // The plugin id is the frame's own, never one the frame sends.
  "passkey.run": {
    needs: { capability: "auth:provide", click: "now" },
    run: ({ owner, pluginId }, [id, extra]) => {
      const ceremonyId = readCeremonyId(id);
      if (!ceremonyId) throw new Error("Bad security key step");
      return runPluginCeremony(
        owner,
        pluginId,
        ceremonyId,
        readCeremonyExtra(extra),
      );
    },
  },
  "port.request": {
    needs: { capability: "device:serial", click: "now" },
    run: ({ owner }, [asked, onData, onClose]) => {
      const options = parseSerialOptions(asked);
      if (!options) throw new Error("Bad serial port options");
      if (typeof onData !== "function" || typeof onClose !== "function") {
        throw new Error("Bad serial port callbacks");
      }
      return requestSerialPort(
        owner,
        options,
        onData as (chunk: Uint8Array) => void,
        onClose as () => void,
      );
    },
  },
  "port.write": {
    needs: { check: "a port the frame opened" },
    run: ({ owner }, [handle, data]) => writeSerial(owner, handle, data),
  },
  "port.close": {
    needs: { check: "a port the frame opened" },
    run: ({ owner }, [handle]) => closeSerial(owner, handle),
  },
  hostPassword: {
    needs: { check: "always refused" },
    run: () => {
      throw new Error("Saved passwords are not available to plugin views");
    },
  },
};

/** Tabs, hosts and what can be done with them. */
const TAB_CALLS: Record<string, FrameCall> = {
  "tabs.openTab": {
    needs: {},
    run: (_connection, [hostId, type, options]) => {
      if (typeof type !== "string") throw new Error("Bad tab type");
      const host = hostId == null ? null : (shellHost(String(hostId)) ?? null);
      shell.openTab(host, type, plainOptions(options));
    },
  },
  "tabs.openSingletonTab": {
    needs: {},
    run: (_connection, [type, options]) => {
      if (typeof type !== "string") throw new Error("Bad tab type");
      shell.openSingletonTab(type, plainOptions(options));
    },
  },
  "tabs.connectHost": {
    needs: {},
    run: (_connection, [hostId, type]) =>
      shell.connectHost(
        hostFor(hostId),
        typeof type === "string" ? type : undefined,
      ),
  },
  "tabs.closeTab": {
    needs: { check: "a tab of its own type" },
    run: ({ pluginId }, [tabId]) => {
      if (typeof tabId !== "string") throw new Error("Bad tab");
      const record = findTab(tabId);
      // Closing a tab that is not open does nothing, as it does in the page.
      if (!record) return;
      if (!ownsTabType(pluginId, record.type)) {
        throw new Error("A plugin can only close its own tabs");
      }
      shell.closeTab(tabId);
    },
  },
  "tabs.show": {
    needs: { click: "now" },
    run: (_connection, [tabId]) => {
      if (typeof tabId !== "string" || !activateTab(tabId)) {
        throw new Error("No such tab");
      }
    },
  },
  "tabs.openRailView": {
    needs: {},
    run: (_connection, [id]) => {
      if (typeof id !== "string") throw new Error("Bad view");
      shell.openRailView(id);
    },
  },
  "tabs.applyLayout": {
    needs: {},
    run: (_connection, [layout, options]) =>
      tabsApi.applyLayout(
        layout as { version: number },
        plainOptions(options) as { name?: string },
      ),
  },
  "tabs.patch": {
    needs: { check: "a tab of its own type" },
    run: async ({ pluginId }, [instanceId, updates]) => {
      const record = findTab(String(instanceId));
      if (!record || !ownsTabType(pluginId, record.type)) {
        throw new Error("A plugin can only change its own tabs");
      }
      const patch = plainOptions(updates);
      if (patch) await patchOpenTab(String(instanceId), patch);
    },
  },
  "hostActions.when": {
    needs: {},
    run: (_connection, [hostId]) => {
      const host = shellHost(String(hostId));
      if (!host) return { pairs: [], pending: false };
      const pairs = hostActionsFor(listHostActions(), host).map((action) => [
        action.pluginId ?? "",
        action.id,
      ]);
      // Uncached answers count as no until their plugin replies.
      return { pairs, pending: answersPending() };
    },
  },
  "hostActions.run": {
    needs: { click: "now", check: "an action the host's menu shows" },
    run: (_connection, [owner, id, hostId]) => {
      const host = hostFor(hostId);
      const action = hostActionsFor(listHostActions(), host).find(
        (entry) => (entry.pluginId ?? "") === owner && entry.id === id,
      );
      if (!action) throw new Error("No such action for this host");
      runHostAction(action, host, shell);
    },
  },
  "companion.toggle": {
    needs: { check: "its own companion" },
    run: ({ pluginId }, [tab, id]) => {
      if (!tab || typeof tab !== "object") throw new Error("Bad tab");
      toggleCompanion(
        tab as Tab,
        typeof id === "string" ? `${pluginId}.${id}` : undefined,
      );
    },
  },
  "hosts.list": {
    needs: { check: "hosts carry only its own settings" },
    run: async ({ pluginId }) =>
      hostsFor(
        pluginId,
        (await getSSHHosts()) as unknown as Record<string, unknown>[],
      ),
  },
  "hosts.changed": { needs: {}, run: () => hostsChanged.notify() },
};

export const FRAME_CALLS: Record<string, FrameCall> = {
  ...OWN_CALLS,
  ...PART_CALLS,
  ...PERSON_CALLS,
  ...GUARDED_CALLS,
  ...TAB_CALLS,
};

/** Why a call is refused, or undefined when it may run. */
function refusalOf(
  connection: FrameConnection,
  { account, capability, click }: Needs,
): string | undefined {
  if (account && isGuestRuntime()) return "Not available on this page";
  if (capability && !hasCapability(connection.pluginId, capability)) {
    return `This plugin may not do that, it needs ${capability}`;
  }
  if (click === "now" && !recentlyUsed(connection)) return "Not allowed now";
  if (
    click === "recent" &&
    Date.now() - connection.lastInteraction > RECENT_CLICK_MS
  ) {
    return "Not allowed now";
  }
  return undefined;
}

export async function handleCall(
  connection: FrameConnection,
  method: string,
  args: unknown[],
): Promise<unknown> {
  const call = Object.hasOwn(FRAME_CALLS, method) ? FRAME_CALLS[method] : null;
  if (!call) {
    noteMissingCall(connection.pluginId, method);
    throw new Error(`Unknown call ${method}`);
  }
  const refused = refusalOf(connection, call.needs);
  if (refused) {
    if (call.refusal === null) return null;
    throw new Error(call.refusal ?? refused);
  }
  return call.run(connection, args);
}

/** Test seam. */
export function resetFrameCalls(): void {
  toastTimes.clear();
}
