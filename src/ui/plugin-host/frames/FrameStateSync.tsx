/**
 * Mirrors the shell's state into frame-state, from which every plugin frame
 * gets its copy. Renders nothing. FrameState mounts it.
 */

import { useEffect, useMemo, useState } from "react";
import i18n from "@/i18n/i18n";
import { useTheme } from "@/look/use-theme";
import { usePermissions } from "@/hooks/use-permissions";
import { useServerStatus } from "@/lib/server-status";
import { readStatusColorScheme } from "@/hooks/use-status-color-scheme";
import { useUiPreferencesContext } from "@/contexts/ui-preferences";
import type { UiPluginPresets } from "@/types/ui-preferences";
import { useSshAuthProviders } from "@/hooks/useSshAuthProviders";
import { useTabTypes } from "@/registry/tab-registry";
import { useCompanionDefs } from "@/registry/companion-registry";
import { useHostActions } from "@/registry/host-contributions";
import { enabledHostProtocols } from "@/registry/host-protocols";
import { useOptionalShell } from "@/shell/controller/shell-context";
import { useIsMobile } from "@/hooks/use-mobile";
import { isElectron } from "@/lib/electron";
import { getUserInfo } from "@/api/auth-api";
import { PLUGIN_SETTINGS_CHANGED_EVENT } from "@/api/plugins-api";
import { rowIconToWire } from "./host-icons";
import { usePluginStore } from "@/registry/plugin-store";
import { useShellHosts, tabsApi } from "@/registry/shell-bridge";
import { onRemoteServerChange, remoteServerUrl } from "../desktop";
import { setSharedState, setTabActivator } from "./frame-state";
import { watchFrameFocus } from "./frame-focus";
import { broadcastToFrames } from "./frame-connection";

/** Another plugin's title as the shell shows it; frames lack its strings. */
function titleText(key: string): string | undefined {
  const text = i18n.t(key);
  return typeof text === "string" && text !== key
    ? text.slice(0, 300)
    : undefined;
}
import { setUiPreferenceSetter } from "./frame-ui-preferences";
import { DataWatchHost } from "@/plugin-host/frames/DataWatchHost";
import { ForeignViewHost } from "@/plugin-host/frames/ForeignViewHost";
import { webSerialAvailable } from "./serial-bridge";
import { frameThemeStyle } from "./frame-theme-tokens";

function useDocumentLook(): { className: string; style: string } {
  const read = () => ({
    className: document.documentElement.className,
    style: document.documentElement.getAttribute("style") ?? "",
  });
  const [look, setLook] = useState(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setLook(read()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });
    return () => observer.disconnect();
  }, []);
  return look;
}

export function FrameStateSync() {
  const { mode } = useTheme();
  const look = useDocumentLook();
  const { hosts, loaded } = useShellHosts();
  const permissions = usePermissions();
  const status = useServerStatus();
  const preferences = useUiPreferencesContext();
  const sshAuth = useSshAuthProviders();
  const tabTypes = useTabTypes();
  const companions = useCompanionDefs();
  const hostActions = useHostActions();
  const shell = useOptionalShell((shell) => ({
    tabs: shell.tabs.list,
    ready: shell.tabs.ready,
    activeId: shell.tabs.activeId,
    setActive: shell.tabs.setActive,
    splits: shell.split.summaries,
  }));

  useEffect(() => watchFrameFocus(), []);
  const isMobile = useIsMobile();
  const store = usePluginStore();

  const framedIds = useMemo(
    () =>
      [...store.records.values()]
        .filter((record) => record.summary.frontendIsolation === "frame")
        .map((record) => record.summary),
    [store],
  );

  useEffect(() => {
    // The theme is all in the root's variables, read once they are set.
    setSharedState({
      theme: {
        className: look.className,
        style: frameThemeStyle(look.style),
        mode,
        // Frames only know the two built in themes; the tokens carry the rest.
        themeId: mode,
        css: [],
      },
    });
  }, [mode, look]);

  useEffect(() => {
    setSharedState({
      shellHosts: hosts.map((host) => ({
        ...(host as unknown as Record<string, unknown>),
        protocols: [
          ...(host.enableSsh !== false ? ["ssh"] : []),
          ...enabledHostProtocols(
            host as {
              pluginSettings?: Record<string, Record<string, unknown>>;
            },
          ).map((protocol) => protocol.id),
        ],
      })),
      hostsLoaded: loaded,
    });
  }, [hosts, loaded]);

  useEffect(() => {
    setSharedState({
      permissions: permissions.permissions,
      permissionsLoaded: permissions.loaded,
    });
  }, [permissions.permissions, permissions.isAdmin, permissions.loaded]);

  useEffect(() => {
    const out: Record<string, { status: string }> = {};
    for (const [hostId, entry] of status.statuses) {
      out[String(hostId)] = { status: String(entry.status) };
    }
    setSharedState({
      hostStatus: out,
      statusColorScheme: readStatusColorScheme(),
    });
  }, [status.statuses]);

  useEffect(() => {
    let cancelled = false;
    void getUserInfo()
      .then((info) => {
        if (cancelled) return;
        setSharedState({
          user: {
            userId: info.userId,
            username: info.username,
            isAdmin: !!info.is_admin,
          },
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const values: Record<string, unknown> = {};
    for (const summary of framedIds) {
      const presets = summary.contributes?.uiPresets as
        UiPluginPresets | undefined;
      values[summary.id] = preferences
        ? preferences.resolvePlugin(summary.id, presets)
        : { ...(presets?.balanced ?? {}) };
    }
    setSharedState({ uiPreferences: values });
    setUiPreferenceSetter(
      preferences
        ? (pluginId, key, value) =>
            preferences.setPluginOverride(pluginId, key, value)
        : null,
    );
  }, [preferences, framedIds]);

  useEffect(() => {
    setSharedState({
      sshAuthTypes: {
        loaded: sshAuth.loaded,
        types: sshAuth.providers
          .filter((option) => option.available)
          .map((option) => ({
            type: option.type,
            labelKey: option.editorTitleKey ?? option.labelKey,
            pluginId: option.pluginId,
            credentialType: option.credentialType,
            supportsBackground: option.supportsBackground,
            quickConnect: option.quickConnect === true,
          })),
      },
    });
  }, [sshAuth.loaded, sshAuth.providers]);

  useEffect(() => {
    const types = new Set<string>();
    const targets: Record<
      string,
      { icon?: { $icon: string }; tab: string; titleKey?: string }
    > = {};
    for (const def of tabTypes) {
      for (const type of def.activityTypes ?? []) {
        types.add(type);
        targets[type] ??= {
          tab: def.id,
          titleKey: def.titleKey,
          icon: rowIconToWire(def.icon),
        };
      }
    }
    setSharedState({ activityTypes: [...types], activityTargets: targets });
  }, [tabTypes]);

  useEffect(() => {
    setSharedState({
      companions: companions.map((def) => ({
        id: def.id,
        titleKey: def.titleKey ?? def.id,
        title: titleText(def.titleKey ?? def.id),
        tabTypes: def.tabTypes ?? [],
        icon: rowIconToWire(def.icon),
      })),
      hostActions: hostActions.map((action) => ({
        id: action.id,
        pluginId: action.pluginId,
        titleKey: action.titleKey,
        title: titleText(action.titleKey),
        kind: action.kind,
        tabType: action.tabType,
        hasRun: typeof action.run === "function",
        priority: action.priority,
        order: action.order,
        icon: rowIconToWire(action.icon),
      })),
    });
  }, [companions, hostActions]);

  const tabs = shell?.tabs;
  const tabsReady = shell?.ready ?? false;
  const activeTabId = shell?.activeId ?? "";
  const setActive = shell?.setActive;
  useEffect(() => {
    setTabActivator(setActive ?? null);
    return () => setTabActivator(null);
  }, [setActive]);
  const splits = shell?.splits;
  useEffect(() => {
    setSharedState({
      activeTabId,
      splits: (splits ?? []).map((split) => ({
        id: split.id,
        label: split.label,
        full: split.full,
        panes: split.panes.map((pane) => ({
          id: pane.id,
          index: pane.index,
          tabId: pane.tabId,
          label: pane.label,
        })),
      })),
    });
  }, [activeTabId, splits]);
  useEffect(() => {
    setSharedState({
      tabs: (tabs ?? []).map((tab) => ({
        id: tab.id,
        instanceId: tab.instanceId,
        type: tab.type,
        label: tab.customLabel ?? tab.label,
        hostId: tab.host ? String(tab.host.id) : null,
      })),
      tabsReady,
      layout: tabsApi.getLayout() as Record<string, unknown> | null,
    });
  }, [tabs, tabsReady]);

  useEffect(() => {
    setSharedState({ isMobile, webSerial: webSerialAvailable() });
  }, [isMobile]);

  useEffect(() => {
    let cancelled = false;
    const read = () =>
      void remoteServerUrl().then((url) => {
        if (!cancelled) {
          setSharedState({
            desktop: { available: isElectron(), remoteServerUrl: url },
          });
        }
      });
    read();
    const stop = onRemoteServerChange(read);
    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  useEffect(() => {
    const onLanguage = (language: string) =>
      broadcastToFrames("language", language);
    i18n.on("languageChanged", onLanguage);
    const onSettings = (event: Event) => {
      const detail = (event as CustomEvent).detail as {
        pluginId?: string;
        scope?: string;
        hostId?: number;
      } | null;
      if (!detail?.pluginId) return;
      broadcastToFrames(
        "settingsChanged",
        { scope: detail.scope, hostId: detail.hostId },
        detail.pluginId,
      );
    };
    window.addEventListener(PLUGIN_SETTINGS_CHANGED_EVENT, onSettings);
    return () => {
      i18n.off("languageChanged", onLanguage);
      window.removeEventListener(PLUGIN_SETTINGS_CHANGED_EVENT, onSettings);
    };
  }, []);

  useEffect(() => {
    // A drag that starts in the shell (a resize handle, a split) must keep
    // getting pointer events when it passes over a frame. A real drag and
    // drop still reaches the frame once it starts.
    const body = document.body;
    const start = (event: PointerEvent) => {
      if (event.button !== 0) return;
      body.classList.add("termix-frames-inert");
    };
    const end = () => body.classList.remove("termix-frames-inert");
    window.addEventListener("pointerdown", start, true);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
    window.addEventListener("dragstart", end, true);
    window.addEventListener("blur", end);
    return () => {
      window.removeEventListener("pointerdown", start, true);
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
      window.removeEventListener("dragstart", end, true);
      window.removeEventListener("blur", end);
      end();
    };
  }, []);

  // Data slots a framed plugin draws run their hooks here, in the page, and
  // other plugins' views a frame places are drawn here over it.
  return (
    <>
      <DataWatchHost />
      <ForeignViewHost />
    </>
  );
}
