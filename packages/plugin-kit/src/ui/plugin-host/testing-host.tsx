/* eslint-disable react-refresh/only-export-components */
/**
 * The Termix side of @termix-ssh/plugin-sdk/testing's renderWithApp.
 *
 * Activates a plugin against the real registries, the real app object and
 * the real SDK bridge, then renders whatever it registered with Testing
 * Library. Shell calls are recorded rather than performed, since there is no
 * AppShell in a unit test.
 */

import type { ReactElement } from "react";
import { render } from "@testing-library/react";
import type {
  HostActionContribution,
  PluginManifest,
} from "@termix-ssh/plugin-sdk/frontend";
import type {
  FrontendPluginModule,
  RenderWithAppOptions,
  RenderedPluginApp,
  ShellCall,
} from "@termix-ssh/plugin-sdk/testing";
import i18n from "@/i18n/i18n";
import { createFrameApp } from "@/plugin-frame/frame-app";
import { encode } from "@/plugin-frame/wire";
import type { PluginSummary } from "@/api/plugins-api";
import { ThemeProvider } from "@/components/theme-provider";
import { SurfaceScope } from "@/components/surface/surface-scope";
import { setPermissionsForTesting } from "@/hooks/use-permissions";
import {
  getTabType,
  listTabTypes,
  type TabShellCallbacks,
} from "@/shell/tab-registry";
import { getPanel, listPanels } from "@/shell/panel-registry";
import { listRegisteredRailItems } from "@/sidebar/rail-items";
import {
  hostActionsFor,
  listHostActions,
  listHostBadges,
  listHostEditorToolbarItems,
  listHostStatusIndicators,
} from "@/sidebar/host-contributions";
import { DataSlot, HostDataItems } from "@/components/data-view/DataSlot";
import { HostLeadingIcon } from "@/sidebar/HostLeadingIcon";
import type { DataValue } from "@/components/data-view/data-value";
import { listHostProtocols } from "@/sidebar/host-protocols";
import {
  getHostEditorSection,
  hostEditorSectionList,
} from "@/sidebar/HostManagerTabs";
import {
  getRegisteredDashboardCard,
  registeredDashboardCardList,
} from "@/dashboard/dashboard-cards-registry";
import {
  getSettingsComponent,
  listSettingsComponents,
} from "@/settings/settings-components";
import {
  getActionSlot,
  getSlotContributions,
  listActions,
  registerSlotContribution as addSlotContribution,
} from "@/shell/action-registry";
import { listPaletteGroups, loadPaletteGroup } from "@/shell/palette-registry";
import {
  listKeybindingActions,
  listKeybindingDefaults,
} from "@/shell/keybinding-registry";
import {
  getLoginMethodUI,
  getSecondFactorUI,
  listLoginMethodUIs,
  listSecondFactorUIs,
} from "./auth-registry";
import { ActionSlot, ComponentSlot } from "@/shell/ActionSlot";
import type { Host, Tab } from "@/types/ui-types";
import { createPluginApp } from "./app";
import { installPluginHostBridge, setPluginApiForTesting } from "./bridge";
import { setRemoteServerUrlForTesting } from "./desktop";
import { setPluginSummaries, setFrontendState } from "./plugin-store";
import {
  notifyShellReady,
  resetShellBridge,
  setShellCallbacks,
  setShellHosts,
  setShellLayoutProvider,
} from "./shell-bridge";
import { PluginViewPlaceholder } from "./PluginViewPlaceholder";
import { resolveLayoutTabTarget } from "@/shell/shell-layout";
import {
  getExtension,
  listExtensions,
  registerExtension as addExtension,
} from "./extension-registry";
import { registerPluginComponent } from "./component-registry";
import { onboardingSteps } from "@/onboarding/onboarding-registry";
import {
  renderFrameViews,
  type FrameViewsOptions,
  type FrameViewsResult,
} from "./testing-frame-views";
import type { WorkspaceTabSnapshot } from "@/types/ui-types";

function recordingShell(calls: ShellCall[]): TabShellCallbacks {
  const record =
    (method: string) =>
    (...args: unknown[]) => {
      calls.push({ method, args });
    };
  return {
    openTab: record("openTab"),
    openSingletonTab: record("openSingletonTab"),
    connectHost: record("connectHost"),
    closeTab: record("closeTab"),
    renameTab: record("renameTab"),
    openRailView: record("openRailView"),
    closeRailView: record("closeRailView"),
    openHostEditor: record("openHostEditor"),
    saveQuickConnect: async (...args) => {
      calls.push({ method: "saveQuickConnect", args });
    },
  };
}

function wrap(element: ReactElement): HTMLElement {
  return render(
    <ThemeProvider defaultTheme="dark" storageKey="termix-test-theme">
      <SurfaceScope className="h-full">{element}</SurfaceScope>
    </ThemeProvider>,
  ).container;
}

/**
 * Runs activate the way a sandboxed frame does and reports what the shell
 * would get, so a plugin's own tests catch what a frame can't carry.
 */
export async function checkFramePlugin(
  plugin: {
    activate: (app: never) => unknown;
    deactivate?: () => unknown;
  },
  options: { manifest: Record<string, unknown> },
): Promise<{
  registrations: { kind: string; data: unknown }[];
  problems: string[];
}> {
  const manifest = options.manifest as unknown as PluginManifest;
  const registrations: { kind: string; data: unknown }[] = [];
  const problems: string[] = [];
  const notInCheck = () => {
    throw new Error("Not available while checking frame registrations");
  };
  const handle = createFrameApp({
    pluginId: manifest.id,
    role: "background",
    manifest,
    register: (_rid, kind, data) => {
      try {
        const wired = encode(data, { exportFn: () => ({ $fn: "fn" }) });
        structuredClone(wired);
        registrations.push({ kind, data: wired });
      } catch (error) {
        problems.push(
          `${kind}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },
    unregister: () => {},
    call: async () => undefined,
    api: new Proxy({}, { get: notInCheck }) as never,
    fetch: notInCheck as never,
    wsUrl: notInCheck as never,
    warn: (message) => problems.push(message),
  });
  try {
    await plugin.activate(handle.app as never);
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }
  try {
    await plugin.deactivate?.();
  } finally {
    handle.dispose();
  }
  return { registrations, problems };
}

/**
 * Renders every view the plugin registers with the mock shell and reports
 * the core requests a plugin frame would be refused, on top of what
 * checkFramePlugin finds.
 */
export async function checkFrameViews(
  plugin: FrontendPluginModule,
  options: FrameViewsOptions,
): Promise<
  FrameViewsResult & {
    registrations: { kind: string; data: unknown }[];
    problems: string[];
  }
> {
  const check = await checkFramePlugin(plugin as never, {
    manifest: options.manifest,
  });
  const points: Array<[string, string]> = [];
  for (const { kind, data } of check.registrations) {
    const record = data as Record<string, unknown>;
    if (kind === "slotContribution" && typeof record.slotId === "string") {
      points.push(["slot", record.slotId]);
    } else if (kind === "extension" && typeof record.pointId === "string") {
      points.push(["extension", record.pointId]);
    } else if (kind === "component" && typeof record.id === "string") {
      points.push(["component", record.id]);
    }
  }
  const views = await renderFrameViews(plugin, renderPlugin, points, options);
  return { ...check, ...views };
}

function missing(kind: string, id: string | number): never {
  throw new Error(`renderWithApp: nothing registered ${kind} "${id}"`);
}

export async function renderPlugin(
  plugin: FrontendPluginModule,
  options: RenderWithAppOptions = {},
): Promise<RenderedPluginApp> {
  const pluginId = options.pluginId ?? options.manifest?.id ?? "test-plugin";
  const manifest = {
    id: pluginId,
    name: pluginId,
    version: "1.0.0",
    description: "",
    author: { name: "test" },
    license: "MIT",
    category: "Productivity",
    engine: { termix: ">=2.9.0", api: "1" },
    capabilities: [],
    ...options.manifest,
  } as PluginManifest;

  installPluginHostBridge();
  resetShellBridge();
  setPermissionsForTesting(options.permissions ?? [], options.isAdmin);
  const hosts = (options.hosts ?? []) as unknown as Host[];
  setShellHosts(hosts);
  const shellCalls: ShellCall[] = [];
  const shell = recordingShell(shellCalls);
  setShellCallbacks(shell);

  // Stands in for AppShell's layout: applying one runs the shell's own
  // restore rules and records which tabs it would open.
  let layout = options.layout ?? null;
  const opened: Array<{ type: string; hostId?: number; label: string }> = [];
  setShellLayoutProvider({
    getLayout: () => layout,
    applyLayout: async (next, applyOptions) => {
      shellCalls.push({ method: "applyLayout", args: [next, applyOptions] });
      layout = next;
      opened.length = 0;
      const skipped: string[] = [];
      const tabs = (next.tabs ?? []) as WorkspaceTabSnapshot[];
      for (const snapshot of tabs) {
        const target = resolveLayoutTabTarget(snapshot, hosts);
        if (target.kind === "skip") {
          skipped.push(snapshot.hostNameSnapshot || snapshot.label);
          continue;
        }
        opened.push({
          type: snapshot.type,
          hostId:
            "host" in target && target.host
              ? Number(target.host.id)
              : undefined,
          label: snapshot.customLabel ?? snapshot.label,
        });
      }
      return { skipped };
    },
  });

  const summary: PluginSummary = {
    id: pluginId,
    name: manifest.name,
    version: manifest.version,
    enabled: true,
    state: "active",
    contributes: (manifest.contributes ?? null) as PluginSummary["contributes"],
    frontend: true,
  };
  setPluginSummaries([summary]);

  if (options.locales) {
    i18n.addResourceBundle(
      "en",
      pluginId,
      options.locales as Record<string, unknown>,
      true,
      true,
    );
  }

  setPluginApiForTesting(
    pluginId,
    (options.api as Parameters<typeof setPluginApiForTesting>[1]) ?? null,
  );
  setRemoteServerUrlForTesting(options.remoteServerUrl ?? null);
  const handle = createPluginApp(pluginId, manifest, summary.contributes, {
    guest: options.guest,
  });
  await plugin.activate(handle.app);
  setFrontendState(pluginId, "active");
  if (options.ready) notifyShellReady();

  // Other plugins' parts the test supplies, drawn in place as in the page.
  const others = options.others ?? {};
  const dropOthers: Array<() => void> = [];
  for (const [slotId, parts] of Object.entries(others.slots ?? {})) {
    for (const part of parts) {
      dropOthers.push(
        addSlotContribution(slotId, {
          titleKey: part.actionId,
          kind: part.component ? "component" : "button",
          pluginId: "other",
          ...part,
        } as never),
      );
    }
  }
  for (const [pointId, items] of Object.entries(others.extensions ?? {})) {
    for (const item of items) {
      dropOthers.push(
        addExtension(pointId, { pluginId: "other", ...item } as never),
      );
    }
  }
  for (const [id, component] of Object.entries(others.components ?? {})) {
    dropOthers.push(registerPluginComponent(id, component as never));
  }

  const mine = <T extends { pluginId?: string }>(items: T[]) =>
    items.filter((item) => item.pluginId === pluginId);
  const unprefixed = (items: { id: string; pluginId?: string }[]) =>
    mine(items).map((item) => item.id.slice(pluginId.length + 1));

  const tabRecord = (type: string, host?: Host): Tab => ({
    id: `${type}-test`,
    instanceId: `${type}-test`,
    type,
    label: type,
    host,
    openedAt: 0,
  });

  return {
    app: handle.app,
    shellCalls,
    registered: {
      railItems: () =>
        mine(listRegisteredRailItems()).map((item) => ({
          id: item.id,
          hidden: item.hidden,
          permission: item.permission,
        })),
      tabs: () => mine(listTabTypes()).map((def) => def.id),
      panels: () => mine(listPanels()).map((panel) => panel.id),
      hostActions: () =>
        mine(listHostActions()).map((action) => ({
          id: action.id,
          tabType: action.tabType,
        })),
      hostActionsFor: (host) =>
        mine(
          hostActionsFor(listHostActions(), host as Host),
        ) as unknown as HostActionContribution[],
      hostProtocols: () =>
        mine(listHostProtocols()).map((protocol) => protocol.id),
      hostEditorSections: () =>
        mine(hostEditorSectionList()).map((section) => section.id),
      dashboardCards: () =>
        mine(registeredDashboardCardList()).map((card) => card.id),
      extensions: (pointId) =>
        mine(listExtensions(pointId)).map((extension) => extension.id),
      settingsComponents: () =>
        listSettingsComponents()
          .filter((key) => key.startsWith(`${pluginId}:`))
          .map((key) => key.slice(pluginId.length + 1)),
      slot: (slotId) =>
        mine(getSlotContributions(slotId)).map(
          (contribution) => contribution.actionId,
        ),
      actions: () => mine(listActions()).map((action) => action.id),
      loginMethods: () => mine(listLoginMethodUIs()).map((method) => method.id),
      secondFactors: () =>
        mine(listSecondFactorUIs()).map((factor) => factor.id),
      paletteGroups: () => mine(listPaletteGroups()).map((group) => group.id),
      keybindingActions: () =>
        mine(listKeybindingActions()).map((action) => action.id),
      keybindingDefaults: () =>
        mine(listKeybindingDefaults()).map((binding) => binding.id),
      onboardingSteps: () => unprefixed(onboardingSteps.list()),
    },

    async loadPaletteGroup(id) {
      const group =
        listPaletteGroups().find((entry) => entry.id === id) ??
        missing("a palette group", id);
      return (await loadPaletteGroup(group)) as never;
    },

    renderTab(type, props = {}) {
      const def = getTabType(type) ?? missing("a tab", type);
      const Component = def.component;
      const host = props.host as Host | undefined;
      return wrap(
        <Component
          tab={tabRecord(type, host)}
          host={host}
          label={type}
          isVisible
          isFocusedPane
          inSplit={false}
          handleRef={null}
          shell={shell}
          {...props}
        />,
      );
    },

    openedTabs: () => opened.map((tab) => ({ ...tab })),

    renderOpenedTab(index) {
      const tab = opened[index] ?? missing("an opened tab at index", index);
      const def = getTabType(tab.type);
      if (!def) {
        // What tabUtils renders for a tab no running plugin registered.
        return wrap(<PluginViewPlaceholder kind="tab" viewId={tab.type} />);
      }
      const Component = def.component;
      return wrap(
        <Component
          tab={tabRecord(tab.type)}
          label={tab.label}
          isVisible
          isFocusedPane
          inSplit={false}
          handleRef={null}
          shell={shell}
        />,
      );
    },

    renderPanel(id, props = {}) {
      const panel = getPanel(id) ?? missing("a panel", id);
      const Component = panel.component;
      return wrap(
        <Component
          active
          shell={shell}
          setEditing={() => {}}
          placement="left"
          {...props}
        />,
      );
    },

    renderExtension(pointId, id, component = "view", props = {}) {
      const extension = getExtension(pointId, id);
      const Component =
        extension?.pluginId === pluginId
          ? extension.components?.[component]
          : undefined;
      if (!Component) missing(`an extension "${component}" component`, id);
      return wrap(<Component {...props} />);
    },

    renderOnboardingStep(id, props = {}) {
      const step =
        onboardingSteps.get(`${pluginId}:${id}`) ??
        missing("an onboarding step", id);
      const Component = step.Component;
      let canContinue = true;
      let beforeNext: (() => boolean | Promise<boolean>) | null = null;
      const element = wrap(
        <Component
          mode="full"
          isAdmin
          isDesktop={false}
          shellReady={false}
          setCanContinue={(ok) => {
            canContinue = ok;
          }}
          setBeforeNext={(fn) => {
            beforeNext = fn;
          }}
          {...props}
        />,
      );
      return {
        element,
        canContinue: () => canContinue,
        next: async () => (beforeNext ? await beforeNext() : true),
      };
    },

    renderDashboardCard(id) {
      const card = getRegisteredDashboardCard(id) ?? missing("a card", id);
      const Component = card.component;
      return wrap(<Component isVisible shell={shell} />);
    },

    renderHostEditorSection(id, props = {}) {
      const section =
        getHostEditorSection(id) ?? missing("a host editor section", id);
      const Component = section.component;
      return wrap(
        <Component
          form={{}}
          setField={() => {}}
          updateForm={() => {}}
          protocols={{}}
          {...props}
        />,
      );
    },

    renderSettingsComponent(componentId, props = {}) {
      const Component =
        getSettingsComponent(pluginId, componentId) ??
        missing("a settings component", componentId);
      return wrap(
        <Component
          pluginId={pluginId}
          values={{}}
          setValue={() => {}}
          running
          {...props}
        />,
      );
    },

    renderLoginMethod(id, props = {}) {
      const method = getLoginMethodUI(id) ?? missing("a login method", id);
      const Component = method.component;
      return wrap(
        <Component
          methodId={id}
          instances={[]}
          rememberMe={false}
          disabled={false}
          submit={async () => {}}
          startRedirect={async () => {}}
          complete={async () => {}}
          {...props}
        />,
      );
    },

    renderSecondFactor(id, props = {}) {
      const factor = getSecondFactorUI(id) ?? missing("a second factor", id);
      const Component = factor.component;
      return wrap(
        <Component
          factorId={id}
          rememberMe={false}
          disabled={false}
          verify={async () => {}}
          challenge={async () => null}
          cancel={() => {}}
          {...props}
        />,
      );
    },

    renderEnrollment(id) {
      const entry = getSecondFactorUI(id) ?? getLoginMethodUI(id);
      const Component =
        entry?.enrollment ?? missing("an enrolment section", id);
      return wrap(<Component />);
    },

    renderSlot(slotId, props = {}) {
      const rowKey = props.rowKey ?? props.hostId ?? props.tabId ?? "row";
      // A data slot also draws older component parts itself.
      const dataSlot =
        getActionSlot(slotId)?.accepts.includes("data") ||
        getSlotContributions(slotId).some((item) => item.kind === "data");
      return wrap(
        <>
          <ActionSlot slotId={slotId} />
          {dataSlot ? (
            <DataSlot slotId={slotId} rowKey={String(rowKey)} context={props} />
          ) : (
            <ComponentSlot slotId={slotId} props={props} />
          )}
        </>,
      );
    },

    readDataValues(slotId, context = {}, rowKey = "row") {
      const values: Record<string, unknown> = {};
      const reporters = getSlotContributions(slotId).filter(
        (item) => item.pluginId === pluginId && item.value,
      );
      const element = wrap(
        <>
          {reporters.map((item) => {
            const Reporter = item.value!;
            return (
              <Reporter
                key={item.actionId}
                context={context}
                rowKey={String(rowKey)}
                report={(value: DataValue[] | null) => {
                  values[item.actionId] = value;
                }}
              />
            );
          })}
        </>,
      );
      return {
        element,
        values: () => ({ ...values }) as Record<string, never>,
      };
    },

    renderHostItems(kind, host) {
      if (kind === "icon") {
        return wrap(<HostLeadingIcon host={host as unknown as Host} />);
      }
      const all =
        kind === "status"
          ? listHostStatusIndicators()
          : kind === "toolbar"
            ? listHostEditorToolbarItems()
            : listHostBadges();
      const items = all.filter((item) => item.pluginId === pluginId);
      return wrap(
        <HostDataItems host={host as unknown as Host} items={items} />,
      );
    },

    async deactivate() {
      try {
        await plugin.deactivate?.();
      } finally {
        for (const drop of dropOthers) drop();
        handle.dispose();
        setFrontendState(pluginId, "inactive");
        setPluginApiForTesting(pluginId, null);
        setRemoteServerUrlForTesting(null);
      }
    },
  };
}

// Registries a shell-level plugin's own tests fill directly, since they
// render parts of the shell without activating a plugin.
export {
  registerHostAction,
  resetHostContributions,
} from "@/sidebar/host-contributions";
export { registerHostProtocol } from "@/sidebar/host-protocols";
export { registerHostSection, resetHostSections } from "@/shell/host-sections";
export {
  registerHostTreeChildren,
  resetHostTreeChildren,
} from "@/shell/host-tree-children";
export {
  RAIL_ITEMS,
  registerRailItem,
  resetRegisteredRailItems,
} from "@/sidebar/rail-items";
export {
  declareActionSlot,
  registerAction,
  registerSlotContribution,
  resetActionRegistry,
} from "@/shell/action-registry";
export { trackTabHandle } from "@/shell/tab-handles";
export {
  registerKeybindingAction,
  registerKeybindingDefault,
  resetKeybindingRegistry,
} from "@/shell/keybinding-registry";
export { LOCAL_ADAPTIVE_PREFERENCES_KEY } from "@/lib/local-adaptive-preferences";
export { HostPluginSections } from "@/settings/HostPluginSections";
export {
  registerDashboardCard,
  resetDashboardCards,
} from "@/dashboard/dashboard-cards-registry";
export {
  resetPluginStore,
  setPluginSummaries,
} from "@/plugin-host/plugin-store";
export { setPermissionsForTesting } from "@/hooks/use-permissions";
export { getRegisteredLayout } from "@/look/layout-registry";
export { ShellControllerProvider } from "@/shell/controller/ShellControllerProvider";
export { ServerStatusProvider } from "@/lib/ServerStatusContext";
export { TabPortals } from "@/shell/stage/TabPortals";
