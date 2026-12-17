/**
 * The app object a framed plugin's activate(app) gets.
 *
 * Every frame of a plugin runs activate. Components stay in the frame under a
 * stable key; the background frame also reports each registration to the
 * shell as plain data (icons by name, components by key, functions by
 * reference), and runs the plugin's hooks for badges, dots and defaults,
 * sending their values.
 */

import { noteLiveWork } from "./frame-liveness";
import type { ComponentType } from "react";
import type {
  Disposer,
  PluginManifest,
  SettingsChangeResult,
  TermixApp,
} from "@termix-ssh/plugin-sdk/frontend";
import { pluginDocsPage, pluginDocsUrl } from "@termix-ssh/plugin-sdk/docs";
import i18n from "@/i18n/i18n";
import { pluginKey } from "@/lib/plugin-i18n";
import { withPluginScope } from "@/plugin-host/scope";
import { registerExtension as registerOwnExtension } from "@/plugin-host/extension-registry";
import { resolvePluginPermission } from "@/plugin-host/bridge";
import { hasPermission } from "@/hooks/use-permissions";
import { iconToWire, isReactElement } from "./wire";
import type { FrameRole, WireComponent } from "./protocol";
import { addHook, removeHook, type HookSpec } from "./frame-hooks";
import { getFrameState, subscribeFrameState } from "./frame-store";
import { isElectron } from "@/lib/electron";

/** A plugin component, keyed for the shell to ask for it again. */
const components = new Map<string, ComponentType<Record<string, unknown>>>();

export function frameComponent(
  key: string,
): ComponentType<Record<string, unknown>> | undefined {
  return components.get(key);
}

/**
 * A plugin may register a view a moment after activate returns, for example
 * once it has asked its backend whether the feature is on. Waits for it.
 */
export async function whenFrameComponent(
  key: string,
  timeoutMs = 8000,
  stepMs = 50,
): Promise<ComponentType<Record<string, unknown>> | undefined> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const component = components.get(key);
    if (component || Date.now() >= end) return component;
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
}

/** Keys of the plugin's components that start with a prefix, in order. */
export function frameComponentKeys(prefix: string): string[] {
  return [...components.keys()].filter((key) => key.startsWith(prefix));
}

export interface FrameAppHost {
  pluginId: string;
  role: FrameRole;
  manifest: PluginManifest;
  /** Sends a registration to the shell (background frame only). */
  register: (rid: string, kind: string, data: Record<string, unknown>) => void;
  unregister: (rid: string) => void;
  /** Calls the shell. */
  call: (method: string, ...args: unknown[]) => Promise<unknown>;
  api: TermixApp["api"];
  /** This plugin's routes on the server the desktop is linked to. */
  remoteApi?: TermixApp["api"];
  fetch: TermixApp["fetch"];
  wsUrl: TermixApp["wsUrl"];
  /** Something the shell can't show, like an icon that isn't Lucide. */
  warn?: (message: string) => void;
  /** On an anonymous page, like a shared session link. */
  guest?: boolean;
}

/** Things that are the shell itself and never run in a frame. */
const SHELL_PARTS =
  "only official plugins running in the page can provide this";
const SHELL_DRAWS =
  "the shell draws these from the backend's fields and prompts, so pass only enrollment";

export function createFrameApp(host: FrameAppHost): {
  app: TermixApp;
  dispose: () => void;
} {
  const { pluginId, manifest } = host;
  const background = host.role === "background";
  const bag: Disposer[] = [];
  let disposed = false;
  let counter = 0;

  const track = (disposer: Disposer): Disposer => {
    if (disposed) {
      try {
        disposer();
      } catch {
        // Never thrown into activate.
      }
      return () => {};
    }
    bag.push(disposer);
    return () => {
      const index = bag.indexOf(disposer);
      if (index >= 0) bag.splice(index, 1);
      disposer();
    };
  };

  const scoped = (component: unknown, componentKey: string): WireComponent => {
    if (typeof component !== "function" && typeof component !== "object") {
      throw new Error(`${pluginId}: ${componentKey} needs a component`);
    }
    components.set(
      componentKey,
      withPluginScope(
        pluginId,
        component as ComponentType<Record<string, unknown>>,
      ),
    );
    return { $component: componentKey };
  };

  const icon = (value: unknown) => {
    const wired = iconToWire(value);
    if (value && !wired) {
      (host.warn ?? console.warn)(
        `${pluginId}: an icon is not a lucide-react icon, so the shell shows the plugin glyph`,
      );
      // A layout draws every icon a plugin gave, so it never gets an empty one.
      return isReactElement(value)
        ? { $icon: "Puzzle", element: true }
        : { $icon: "Puzzle" };
    }
    return wired;
  };

  /** Records one registration and returns its disposer. */
  const add = (
    kind: string,
    data: Record<string, unknown>,
    options: { componentKeys?: string[]; hooks?: HookSpec[] } = {},
  ): Disposer => {
    const rid = `${kind}#${++counter}`;
    if (background) {
      host.register(rid, kind, data);
      for (const spec of options.hooks ?? []) addHook(spec);
    }
    return track(() => {
      for (const componentKey of options.componentKeys ?? []) {
        components.delete(componentKey);
      }
      if (background) {
        for (const spec of options.hooks ?? []) removeHook(spec.key);
        host.unregister(rid);
      }
    });
  };

  // Status indicators and editor toolbar items: plain values only in a frame.
  const hostValue = (
    kind: string,
    prefix: string,
    item: {
      id: string;
      when: unknown;
      order?: number;
      component?: unknown;
      useValue?: (host: never) => unknown;
    },
  ): Disposer => {
    if (item.component || !item.useValue) {
      throw new Error(
        `${pluginId}: a framed plugin's ${kind} needs useValue, components can't run in a frame`,
      );
    }
    const valueKey = `${prefix}:${item.id}:value`;
    return add(
      kind,
      { id: item.id, when: item.when, order: item.order, valueKey },
      {
        hooks: [
          {
            key: valueKey,
            use: item.useValue as HookSpec["use"],
            perHost: true,
          },
        ],
      },
    );
  };

  const declared = (list: unknown, id: string) =>
    Array.isArray(list) &&
    list.some(
      (entry) =>
        entry === id ||
        (!!entry &&
          typeof entry === "object" &&
          (entry as { id?: unknown }).id === id),
    );

  const contributes = (manifest.contributes ?? {}) as Record<string, unknown>;

  const requireDeclared = (field: string[], id: string, what: string): void => {
    if (!field.some((name) => declared(contributes[name], id))) {
      throw new Error(
        `${pluginId}: ${what} "${id}" is not declared in manifest contributes.${field[0]}`,
      );
    }
  };

  const app: TermixApp = {
    pluginId,
    manifest,
    guest: host.guest === true,

    registerRailItem(item) {
      requireDeclared(["panels", "tabs"], item.id, "rail item");
      const { icon: itemIcon, useBadge, useStatus, ...rest } = item;
      const hooks: HookSpec[] = [];
      if (useBadge) {
        hooks.push({ key: `rail:${item.id}:badge`, use: useBadge });
      }
      if (useStatus) {
        hooks.push({ key: `rail:${item.id}:status`, use: useStatus });
      }
      return add(
        "railItem",
        {
          ...rest,
          icon: icon(itemIcon),
          badgeKey: useBadge ? `rail:${item.id}:badge` : undefined,
          statusKey: useStatus ? `rail:${item.id}:status` : undefined,
        },
        { hooks },
      );
    },

    registerPanel(id, component, options) {
      requireDeclared(["panels", "tabs"], id, "panel");
      const componentKey = `panel:${id}`;
      return add(
        "panel",
        {
          id,
          component: scoped(component, componentKey),
          keepMounted: options?.keepMounted,
        },
        { componentKeys: [componentKey] },
      );
    },

    registerTab(type, component, options = {}) {
      requireDeclared(["tabs"], type, "tab type");
      const componentKey = `tab:${type}`;
      const keys = [componentKey];
      const { standalone, icon: tabIcon, ...rest } = options;
      let standaloneRef: WireComponent | undefined;
      if (standalone) {
        keys.push(`tab:${type}:standalone`);
        standaloneRef = scoped(standalone, `tab:${type}:standalone`);
      }
      return add(
        "tab",
        {
          ...rest,
          id: type,
          icon: icon(tabIcon),
          component: scoped(component, componentKey),
          standalone: standaloneRef,
        },
        { componentKeys: keys },
      );
    },

    registerCompanion(id, component, options = {}) {
      const componentKey = `companion:${id}`;
      const { useDefaults, icon: companionIcon, ...rest } = options;
      const hooks: HookSpec[] = useDefaults
        ? [{ key: `companion:${id}:defaults`, use: useDefaults }]
        : [];
      return add(
        "companion",
        {
          ...rest,
          id,
          icon: icon(companionIcon),
          component: scoped(component, componentKey),
          defaultsKey: useDefaults ? `companion:${id}:defaults` : undefined,
        },
        { componentKeys: [componentKey], hooks },
      );
    },

    registerCompanionLayout(tabType, resolve) {
      return add("companionLayout", { tabType, resolve });
    },

    toggleCompanion(tab, id) {
      void host.call("companion.toggle", tab, id);
    },

    registerHostEditorSection(section) {
      const componentKey = `hostSection:${section.id}`;
      const { component, icon: sectionIcon, ...rest } = section;
      return add(
        "hostEditorSection",
        {
          ...rest,
          icon: icon(sectionIcon),
          component: scoped(component, componentKey),
        },
        { componentKeys: [componentKey] },
      );
    },

    registerHostAction(action) {
      const { icon: actionIcon, ...rest } = action;
      return add("hostAction", { ...rest, icon: icon(actionIcon) });
    },

    registerHostProtocol(protocol) {
      return add("hostProtocol", { ...protocol, icon: icon(protocol.icon) });
    },

    registerHostBadge(badge) {
      if (badge.component) {
        throw new Error(
          `${pluginId}: a framed plugin's host badge can only be a dot or a value (useDot, useValue)`,
        );
      }
      const hooks: HookSpec[] = [];
      if (badge.useDot) {
        hooks.push({
          key: `badge:${badge.id}:dot`,
          use: badge.useDot,
          perHost: true,
        });
      }
      if (badge.useValue) {
        hooks.push({
          key: `badge:${badge.id}:value`,
          use: badge.useValue,
          perHost: true,
        });
      }
      return add(
        "hostBadge",
        {
          id: badge.id,
          when: badge.when,
          order: badge.order,
          dotKey: badge.useDot ? `badge:${badge.id}:dot` : undefined,
          valueKey: badge.useValue ? `badge:${badge.id}:value` : undefined,
        },
        { hooks },
      );
    },

    registerHostTreeChildren(provider) {
      // Runs only for hosts a layout shows expanded, one row per host.
      const valueKey = `tree:${provider.id}:children`;
      const useChildren = provider.useChildren as (host: never) => unknown;
      return add(
        "hostTreeChildren",
        {
          id: provider.id,
          titleKey: provider.titleKey,
          when: provider.when,
          order: provider.order,
          valueKey,
        },
        {
          hooks: [
            {
              key: valueKey,
              // A hook is always called, so a host that loads late gets a bare one first.
              use: ((context: { host?: never; hostId?: unknown }) =>
                useChildren(
                  context.host ?? ({ id: context.hostId } as never),
                )) as HookSpec["use"],
              perRow: true,
            },
          ],
        },
      );
    },

    registerHostStatusIndicator(indicator) {
      return hostValue("hostStatusIndicator", "status", indicator);
    },

    registerHostEditorToolbarItem(item) {
      return hostValue("hostEditorToolbarItem", "toolbar", item);
    },

    registerHostIcon(item) {
      return hostValue("hostIcon", "icon", item);
    },

    registerHostSection(section) {
      const componentKey = `hostPage:${section.id}`;
      const { component, ...rest } = section;
      return add(
        "hostSection",
        { ...rest, component: scoped(component, componentKey) },
        { componentKeys: [componentKey] },
      );
    },

    registerHostContextMenuItem(item) {
      const { icon: itemIcon, ...rest } = item;
      return add("hostContextMenuItem", { ...rest, icon: icon(itemIcon) });
    },

    registerPaletteEntry(entry) {
      const { icon: entryIcon, ...rest } = entry as typeof entry & {
        icon?: unknown;
      };
      return add("paletteEntry", { ...rest, icon: icon(entryIcon) });
    },

    registerPaletteGroup(group) {
      return add("paletteGroup", { ...group });
    },

    registerKeybindingAction(action) {
      const keys: string[] = [];
      const { editor, summary, ...rest } = action;
      let editorRef: WireComponent | undefined;
      let summaryRef: WireComponent | undefined;
      if (editor) {
        keys.push(`keybinding:${action.id}:editor`);
        editorRef = scoped(editor, `keybinding:${action.id}:editor`);
      }
      if (summary) {
        keys.push(`keybinding:${action.id}:summary`);
        summaryRef = scoped(summary, `keybinding:${action.id}:summary`);
      }
      return add(
        "keybindingAction",
        { ...rest, editor: editorRef, summary: summaryRef },
        { componentKeys: keys },
      );
    },

    registerKeybindingDefault(binding) {
      return add("keybindingDefault", { ...binding });
    },

    registerDashboardCard(card) {
      requireDeclared(["dashboardCards"], card.id, "dashboard card");
      const componentKey = `card:${card.id}`;
      const { component, ...rest } = card;
      return add(
        "dashboardCard",
        { ...rest, component: scoped(component, componentKey) },
        { componentKeys: [componentKey] },
      );
    },

    registerExtension(pointId, extension) {
      const keys: string[] = [];
      const {
        components: parts,
        icon: extensionIcon,
        ...rest
      } = extension as typeof extension & { icon?: unknown };
      const wired: Record<string, WireComponent> = {};
      for (const [name, component] of Object.entries(parts ?? {})) {
        const componentKey = `ext:${pointId}:${extension.id}:${name}`;
        keys.push(componentKey);
        wired[name] = scoped(component, componentKey);
      }
      // Kept in this frame too, so the plugin can read its own extensions
      // with their components (Homepage's own widgets).
      const dropOwn = track(
        registerOwnExtension(pointId, { ...extension, pluginId }),
      );
      const drop = add(
        "extension",
        {
          ...rest,
          pointId,
          icon: icon(extensionIcon),
          components: parts ? wired : undefined,
        },
        { componentKeys: keys },
      );
      return () => {
        dropOwn();
        drop();
      };
    },

    listHosts: () =>
      host.call("hosts.list") as Promise<
        Awaited<ReturnType<TermixApp["listHosts"]>>
      >,

    getHost(hostId) {
      const found = getFrameState().hosts.find(
        (entry) => entry.id === String(hostId),
      );
      return found as unknown as ReturnType<TermixApp["getHost"]>;
    },

    registerSettingsComponent(componentId, component) {
      const componentKey = `settings:${componentId}`;
      return add(
        "settingsComponent",
        { componentId, component: scoped(component, componentKey) },
        { componentKeys: [componentKey] },
      );
    },

    registerAction(id, handler, options = {}) {
      return add("action", {
        id,
        handler,
        permission: options.permission,
        private: options.private === true,
      });
    },

    declareActionSlot(slot) {
      return add("actionSlot", { ...slot });
    },

    registerSlotContribution(slotId, contribution) {
      const keys: string[] = [];
      const { component, useValue, icon: slotIcon, ...rest } = contribution;
      let componentRef: WireComponent | undefined;
      if (component) {
        const componentKey = `slot:${slotId}:${contribution.actionId}`;
        keys.push(componentKey);
        componentRef = scoped(component, componentKey);
      }
      const valueKey = useValue
        ? `data:${slotId}:${contribution.actionId}`
        : undefined;
      const hooks: HookSpec[] =
        valueKey && useValue
          ? [{ key: valueKey, use: useValue, perRow: true }]
          : [];
      return add(
        "slotContribution",
        {
          ...rest,
          slotId,
          icon: icon(slotIcon),
          component: componentRef,
          valueKey,
        },
        { componentKeys: keys, hooks },
      );
    },

    registerOnboardingStep(step) {
      const componentKey = `onboarding:${step.id}`;
      const { component, icon: stepIcon, ...rest } = step;
      return add(
        "onboardingStep",
        {
          ...rest,
          icon: icon(stepIcon),
          component: scoped(component, componentKey),
        },
        { componentKeys: [componentKey] },
      );
    },

    invokeAction: (id, ...args) => host.call("invokeAction", id, ...args),

    registerComponent(id, component) {
      const componentKey = `component:${id}`;
      return add(
        "component",
        { id, component: scoped(component, componentKey) },
        { componentKeys: [componentKey] },
      );
    },

    registerSshAuthEditor(editor) {
      const keys: string[] = [];
      const { component, ...rest } = editor;
      let componentRef: WireComponent | undefined;
      if (component) {
        const componentKey = `sshAuthEditor:${editor.authType}`;
        keys.push(componentKey);
        componentRef = scoped(component, componentKey);
      }
      return add(
        "sshAuthEditor",
        { ...rest, component: componentRef },
        { componentKeys: keys },
      );
    },

    // The login screen and second factor step are drawn by the shell from
    // what the backend describes; a frame only brings the enrolment screen.
    registerLoginMethod(method) {
      if (method.component) {
        throw new Error(`${pluginId}: login method screens: ${SHELL_DRAWS}`);
      }
      if (!method.enrollment) return () => {};
      const componentKey = `loginEnrollment:${method.id}`;
      return add(
        "loginEnrollment",
        {
          id: method.id,
          titleKey: method.titleKey,
          enrollment: scoped(method.enrollment, componentKey),
        },
        { componentKeys: [componentKey] },
      );
    },

    registerSecondFactorUI(factor) {
      if (factor.component) {
        throw new Error(`${pluginId}: second factor screens: ${SHELL_DRAWS}`);
      }
      if (!factor.enrollment) return () => {};
      const componentKey = `factorEnrollment:${factor.id}`;
      return add(
        "factorEnrollment",
        {
          id: factor.id,
          titleKey: factor.titleKey,
          enrollment: scoped(factor.enrollment, componentKey),
        },
        { componentKeys: [componentKey] },
      );
    },

    registerLayout() {
      throw new Error(`${pluginId}: layouts: ${SHELL_PARTS}`);
    },

    t: ((value: string, options?: Record<string, unknown> | string) =>
      i18n.t(
        pluginKey(pluginId, value),
        options as Record<string, unknown>,
      )) as TermixApp["t"],

    hasPermission: async (permission) => {
      try {
        return await hasPermission(
          resolvePluginPermission(pluginId, permission),
        );
      } catch {
        return false;
      }
    },

    api: host.api,
    // As in the page: "remote" reaches the linked server in the desktop app,
    // and anything else, or the web, is api itself.
    apiFor: (origin) =>
      origin === "remote" && host.remoteApi && isElectron()
        ? host.remoteApi
        : host.api,
    fetch: host.fetch,
    wsUrl: host.wsUrl,

    tabs: {
      openTab: (target, type, options) =>
        void host.call(
          "tabs.openTab",
          target ? String(target.id) : null,
          type,
          options,
        ),
      openSingletonTab: (type, options) =>
        void host.call("tabs.openSingletonTab", type, options),
      connectHost: (target, type) =>
        void host.call("tabs.connectHost", String(target.id), type),
      closeTab: (tabId) => void host.call("tabs.closeTab", tabId),
      openRailView: (id) => void host.call("tabs.openRailView", id),
      getLayout: () =>
        getFrameState().layout as ReturnType<TermixApp["tabs"]["getLayout"]>,
      applyLayout: (layout, options) =>
        host.call("tabs.applyLayout", layout, options) as Promise<{
          skipped: string[];
        }>,
      onChange: (listener) => {
        noteLiveWork("tabs.onChange");
        let last = getFrameState().tabs;
        return track(
          subscribeFrameState(() => {
            const next = getFrameState().tabs;
            if (next === last) return;
            last = next;
            listener();
          }),
        );
      },
      onReady: (listener) => {
        if (getFrameState().tabsReady) {
          queueMicrotask(listener);
          return () => {};
        }
        let unsubscribe: () => void = () => {};
        unsubscribe = subscribeFrameState(() => {
          if (!getFrameState().tabsReady) return;
          unsubscribe();
          listener();
        });
        return track(() => unsubscribe());
      },
    },

    confirm: (options) => host.call("confirm", options) as Promise<boolean>,

    stepUp: () => host.call("stepUp") as Promise<boolean>,

    requestSettingsChange: (request) =>
      host.call("settings.request", request) as Promise<SettingsChangeResult>,

    openDiagnostics: (options) => {
      void host.call("diagnostics.open", options ?? {}).catch(() => {});
    },

    downloadFromApi: async (path, options) => {
      await host.call("download.url", path, options?.fileName);
    },

    deepLinks: {
      onOpen: (listener) => {
        void host.call("deepLinks.listen", listener).catch(() => {});
        return () => {};
      },
    },

    session: {
      signOut: () => host.call("session.signOut") as Promise<void>,
      reload: () => host.call("session.reload") as Promise<boolean>,
    },

    auth: {
      webauthn: (ceremonyId, extra) =>
        host.call("passkey.run", ceremonyId, extra ?? {}) as Promise<
          Record<string, unknown>
        >,
    },

    serial: {
      get available() {
        return getFrameState().webSerial === true;
      },
      async request(options, events) {
        const handle = (await host.call(
          "port.request",
          options,
          (chunk: Uint8Array) => events.onData(chunk),
          () => events.onClose(),
        )) as string | null;
        if (!handle) return null;
        return {
          write: (data) =>
            host.call("port.write", handle, data) as Promise<void>,
          close: () => host.call("port.close", handle) as Promise<void>,
        };
      },
    },

    docs: (() => {
      const url = pluginDocsUrl(manifest?.docs);
      const page = (name?: string, anchor?: string) =>
        url ? pluginDocsPage(url, name, anchor) : null;
      return {
        url,
        page,
        open(name?: string, anchor?: string) {
          const target = page(name, anchor);
          if (target) void host.call("openUrl", target);
        },
      };
    })(),

    desktop: {
      get available() {
        return getFrameState().desktop.available;
      },
      // Asked each time: the shared state is read once when the shell
      // starts, which can be before the desktop's link can be looked up.
      remoteServerUrl: async () =>
        ((await host.call("desktop.remoteServerUrl")) as string | null) ?? null,
      onRemoteServerChange: (listener) => {
        noteLiveWork("desktop.onRemoteServerChange");
        let last = getFrameState().desktop.remoteServerUrl;
        return track(
          subscribeFrameState(() => {
            const next = getFrameState().desktop.remoteServerUrl;
            if (next === last) return;
            last = next;
            listener();
          }),
        );
      },
    },

    // Not live work: the shell starts this frame when its settings change.
    onSettingsChanged: (listener) => {
      const handler = (event: Event) => {
        const detail = (event as CustomEvent).detail as {
          pluginId?: string;
          scope: "admin" | "user" | "host";
          hostId?: number;
        };
        if (detail?.pluginId !== pluginId) return;
        listener({ scope: detail.scope, hostId: detail.hostId });
      };
      window.addEventListener("termix:plugin-settings-changed", handler);
      return track(() =>
        window.removeEventListener("termix:plugin-settings-changed", handler),
      );
    },

    onDispose(dispose) {
      if (disposed) {
        dispose();
        return;
      }
      bag.push(dispose);
    },
  };

  (app as unknown as { frame: unknown }).frame = {
    role: host.role,
    available: true,
  };

  return {
    app,
    dispose() {
      disposed = true;
      while (bag.length > 0) {
        const disposer = bag.pop()!;
        try {
          disposer();
        } catch (error) {
          console.error(`[plugins] ${pluginId}: a disposer threw`, error);
        }
      }
    },
  };
}
