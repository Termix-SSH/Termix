/**
 * How each kind of registration a framed plugin made is registered in the
 * shell: components become frame views, functions become calls into the frame
 * and hooks read the values it sends.
 */

import { toPluginHostRecord } from "@/plugin-host/host-record";
import { useEffect } from "react";
import type { PluginHostRecord } from "@/app-api";
import { addDataRow } from "./data-rows";
import { useFrameValue } from "./frame-values";
import {
  companionProps,
  framed,
  hostSectionProps,
  plainProps,
} from "./frame-views";
import { extensionFit } from "./slot-fit";

export interface Registration {
  rid: string;
  kind: string;
  /** As the frame sent it, functions still references. */
  raw: unknown;
  data: Record<string, unknown>;
  dispose: () => void;
  memos: Map<string, (...args: unknown[]) => unknown>;
  /** A redraw is queued on the shared timer. */
  refreshQueued: boolean;
  refreshes: number[];
}

export type UseNeed = () => void;

/** A host value the frame sent, as a hook. */
function hostTableValue(pluginId: string, key: string, useNeed: UseNeed) {
  return (host: { id: string | number }) => {
    useNeed();
    const table = useFrameValue(pluginId, key) as
      Record<string, unknown> | undefined;
    return (table?.[String(host.id)] as never) ?? null;
  };
}

/**
 * A data slot row, as a hook: tells the frame the row is on screen (so its
 * hook runs for it) and reads the value the frame sent back.
 */
function rowTableValue(pluginId: string, key: string, useNeed: UseNeed) {
  return (context: Record<string, unknown>, rowKey: string) => {
    useNeed();
    let json = "";
    try {
      json = JSON.stringify(context);
    } catch {
      json = "";
    }
    useEffect(
      () => addDataRow(pluginId, key, rowKey, json ? JSON.parse(json) : {}),
      [rowKey, json],
    );
    const table = useFrameValue(pluginId, key) as
      Record<string, unknown> | undefined;
    return (table?.[rowKey] as never) ?? null;
  };
}

interface ReplayParts {
  pluginId: string;
  /** The plugin's app object, by method name. */
  app: Record<string, (...args: unknown[]) => () => void>;
  /** A function of the frame as one that answers from memory. */
  memo: (
    record: Registration,
    field: string,
    fn: unknown,
    fallback: unknown,
    mapArgs?: (args: unknown[]) => unknown[],
    keyOf?: (args: unknown[]) => unknown[],
  ) => ((...args: unknown[]) => unknown) | undefined;
  /** Keeps the frame up while the part is mounted. */
  useNeed: UseNeed;
  /** Keeps the frame up only while the value is not known yet. */
  useNeedUntil: (known: boolean) => void;
}

/** Makes the function that registers a record and gives back its dispose. */
export function createReplay({
  pluginId,
  app,
  memo,
  useNeed,
  useNeedUntil,
}: ReplayParts): (record: Registration) => () => void {
  // The shell's own tab and host objects never cross: a plain tab record
  // and the host as this plugin may see it.
  const plainHost = (host: unknown) =>
    host && typeof host === "object" && "id" in host
      ? toPluginHostRecord(
          host as Parameters<typeof toPluginHostRecord>[0],
          pluginId,
        )
      : host;
  const plainTab = (tab: unknown) => {
    if (!tab || typeof tab !== "object") return tab;
    const record = tab as Record<string, unknown>;
    return {
      id: record.id,
      instanceId: record.instanceId,
      type: record.type,
      label: record.label,
      hostId: (record.host as { id?: unknown } | undefined)?.id,
    };
  };
  const tabAndHost = (args: unknown[]) => [
    plainTab(args[0]),
    plainHost(args[1]),
  ];
  // Every tab has a new id, so answers are kept per tab type and host.
  const tabKey = (args: unknown[]) => {
    const tab = args[0] as Record<string, unknown> | null | undefined;
    return [
      tab && typeof tab === "object"
        ? {
            type: tab.type,
            embedded: String(tab.id ?? "").startsWith("embed-"),
          }
        : tab,
      ...args.slice(1),
    ];
  };
  const hostFirst = (args: unknown[]) => [plainHost(args[0]), ...args.slice(1)];
  // A slot owner's context may carry a host with every plugin's settings.
  const scopedContext = (context: unknown) => {
    if (!context || typeof context !== "object") return context;
    const record = context as Record<string, unknown>;
    return "host" in record
      ? { ...record, host: plainHost(record.host) }
      : record;
  };

  const fit = (
    ref: unknown,
    how: Parameters<typeof framed>[2],
    adapt?: Parameters<typeof framed>[3],
    variant?: string,
  ) => framed(pluginId, ref, how, adapt, variant);

  return (record: Registration): (() => void) => {
    const data = record.data;
    const m = (
      field: string,
      fallback: unknown,
      mapArgs?: (args: unknown[]) => unknown[],
      keyOf?: (args: unknown[]) => unknown[],
    ) => memo(record, field, data[field], fallback, mapArgs, keyOf);
    switch (record.kind) {
      case "railItem":
        return app.registerRailItem({
          ...data,
          useBadge: data.badgeKey
            ? () => {
                useNeed();
                return useFrameValue(pluginId, String(data.badgeKey)) as
                  number | null;
              }
            : undefined,
          useStatus: data.statusKey
            ? () => {
                useNeed();
                return useFrameValue(pluginId, String(data.statusKey));
              }
            : undefined,
        });
      case "panel":
        return app.registerPanel(
          data.id,
          fit(data.component, "fill", plainProps, "panel"),
          { keepMounted: data.keepMounted },
        );
      case "tab":
        return app.registerTab(
          data.id,
          fit(data.component, "fill", plainProps),
          {
            ...data,
            component: undefined,
            standalone: fit(data.standalone, "fill", plainProps),
            restore: m("restore", true, hostFirst),
            preload: undefined,
          },
        );
      case "companion":
        return app.registerCompanion(
          data.id,
          fit(data.component, "fill", companionProps(pluginId), "companion"),
          {
            ...data,
            component: undefined,
            when: m("when", false, tabAndHost, tabKey),
            useDefaults: data.defaultsKey
              ? () => {
                  const value = useFrameValue(
                    pluginId,
                    String(data.defaultsKey),
                  ) as Record<string, unknown> | undefined;
                  // Defaults change only with settings, which start the
                  // frame anyway, so a known value needs no frame.
                  useNeedUntil(value !== undefined);
                  return value ?? {};
                }
              : undefined,
          },
        );
      case "companionLayout":
        return app.registerCompanionLayout(
          data.tabType,
          m("resolve", {}, hostFirst),
        );
      case "hostEditorSection":
        return app.registerHostEditorSection({
          ...data,
          // Hidden until the frame answers, so a section for a protocol that
          // is off never flashes in.
          visible: m("visible", false),
          component: fit(
            data.component,
            "content",
            hostSectionProps,
            "hostEditor",
          ),
        });
      case "hostAction":
        return app.registerHostAction({
          ...data,
          when: m("when", false),
          label: m("label", undefined),
          items: m("items", undefined),
        });
      case "hostProtocol":
        return app.registerHostProtocol({ ...data });
      case "hostBadge":
        return app.registerHostBadge({
          id: data.id,
          order: data.order,
          when: m("when", false),
          useValue: data.valueKey
            ? hostTableValue(pluginId, String(data.valueKey), useNeed)
            : undefined,
        });
      case "hostTreeChildren": {
        const useRow = rowTableValue(pluginId, String(data.valueKey), useNeed);
        return app.registerHostTreeChildren({
          id: data.id,
          titleKey: data.titleKey,
          order: data.order,
          when: m("when", false),
          useChildren: (host: PluginHostRecord) =>
            useRow({ hostId: host.id }, String(host.id)) as never,
        });
      }
      case "hostStatusIndicator":
        return app.registerHostStatusIndicator({
          id: data.id,
          order: data.order,
          when: m("when", false),
          useValue: hostTableValue(pluginId, String(data.valueKey), useNeed),
        });
      case "hostIcon":
        return app.registerHostIcon({
          id: data.id,
          order: data.order,
          when: m("when", false),
          useValue: hostTableValue(pluginId, String(data.valueKey), useNeed),
        });
      case "hostEditorToolbarItem":
        return app.registerHostEditorToolbarItem({
          id: data.id,
          order: data.order,
          when: m("when", false),
          useValue: hostTableValue(pluginId, String(data.valueKey), useNeed),
        });
      case "hostSection":
        return app.registerHostSection({
          ...data,
          when: m("when", false),
          component: fit(data.component, "content", plainProps),
        });
      case "hostContextMenuItem":
        return app.registerHostContextMenuItem({
          ...data,
          when: m("when", false),
        });
      case "paletteEntry":
        return app.registerPaletteEntry({ ...data, when: m("when", false) });
      case "paletteGroup":
        return app.registerPaletteGroup({ ...data });
      case "keybindingAction":
        return app.registerKeybindingAction({
          ...data,
          editor: fit(data.editor, "content", plainProps),
          summary: fit(data.summary, "inline", plainProps),
          validate: m("validate", null),
        });
      case "keybindingDefault":
        return app.registerKeybindingDefault({ ...data });
      case "dashboardCard":
        return app.registerDashboardCard({
          ...data,
          component: fit(data.component, "fill", plainProps, "card"),
        });
      case "extension": {
        const { pointId, components, ...rest } = data as Record<
          string,
          unknown
        > & { components?: Record<string, unknown> };
        const parts = components
          ? Object.fromEntries(
              Object.entries(components).map(([name, ref]) => [
                name,
                fit(ref, extensionFit(name), plainProps),
              ]),
            )
          : undefined;
        return app.registerExtension(pointId, { ...rest, components: parts });
      }
      case "settingsComponent":
        return app.registerSettingsComponent(
          data.componentId,
          fit(data.component, "content", plainProps),
        );
      case "action":
        return app.registerAction(data.id, data.handler, {
          permission: data.permission,
          private: data.private === true,
        });
      case "actionSlot":
        return app.declareActionSlot({ ...data });
      case "slotContribution": {
        const { slotId, component, valueKey, ...rest } = data;
        // Overlays draw inside the background frame, next to the code that
        // fills them.
        if (slotId === "shell.overlay") return () => {};
        return app.registerSlotContribution(slotId, {
          ...rest,
          component: component
            ? fit(component, { slot: String(slotId) }, plainProps)
            : undefined,
          useValue: valueKey
            ? rowTableValue(pluginId, String(valueKey), useNeed)
            : undefined,
          when: m("when", false, (args) => [scopedContext(args[0])]),
        });
      }
      case "onboardingStep":
        return app.registerOnboardingStep({
          ...data,
          component: fit(data.component, "fill", plainProps),
          when: m("when", false),
        });
      case "component":
        return app.registerComponent(
          data.id,
          fit(data.component, "content", plainProps),
        );
      case "loginEnrollment":
        return app.registerLoginMethod({
          id: data.id,
          titleKey: data.titleKey,
          enrollment: fit(data.enrollment, "content", plainProps),
        } as never);
      case "factorEnrollment":
        return app.registerSecondFactorUI({
          id: data.id,
          titleKey: data.titleKey,
          enrollment: fit(data.enrollment, "content", plainProps),
        } as never);
      case "sshAuthEditor":
        return app.registerSshAuthEditor({
          ...data,
          component: fit(data.component, "content", plainProps),
        });
      default:
        console.warn(
          `[plugins] ${pluginId}: unknown registration ${record.kind}`,
        );
        return () => {};
    }
  };
}
