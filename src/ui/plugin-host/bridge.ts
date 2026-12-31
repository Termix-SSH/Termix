import { toPluginHostRecord } from "@/plugin-host/host-record";
import { hostsChanged } from "@/lib/change-events";
import { readLocal } from "@/lib/local-storage";
import { useCallback, useEffect, useMemo, useState } from "react";
import { isElectron } from "@/lib/electron";
import { readStatusColorScheme } from "@/hooks/use-status-color-scheme";
import { enabledHostProtocols } from "@/registry/host-protocols";
import { useHostActions } from "@/registry/host-contributions";
import { tabTypeForActivity, useTabTypes } from "@/registry/tab-registry";
import { useCompanionDefs } from "@/registry/companion-registry";
import { getExtension, useExtensions } from "@/registry/extension-registry";
import { useTranslation as useI18nTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  __setPluginHost,
  type ExtensionContribution,
  type HostActionContribution,
  type PluginHostBridge,
  type SettingsScope,
  type SettingsState,
} from "@/app-api";
import { usePermissions } from "@/hooks/use-permissions";
import { useTheme } from "@/look/use-theme";
import { createPluginApi, pluginApiFor } from "@/api/plugin-transport";
import {
  getPluginAdminSettings,
  getPluginHostSettings,
  getPluginUserSettings,
  PLUGIN_SETTINGS_CHANGED_EVENT,
  updatePluginAdminSettings,
  updatePluginHostSettings,
  updatePluginUserSettings,
} from "@/api/plugins-api";
import { getCookie, setCookie } from "@/api/client";
import { getUserInfo } from "@/api/auth-api";
import { logActivity } from "@/api/dashboard-api";
import { getCredentials, getHostPassword } from "@/api/credentials-api";
import { getSSHHosts } from "@/api/ssh-host-management-api";
import {
  getUserPreferences,
  parseCustomKeybindings,
  patchOpenTab,
} from "@/api/open-tabs-api";
import { runKeybindingAction } from "@/registry/keybinding-registry";
import { usePluginScope } from "@/contexts/plugin-scope";
import { usePluginDocsUrl } from "@/components/use-plugin-docs-url";
import { knownPluginIds, usePluginStore } from "@/registry/plugin-store";
import { useUiPreferencesContext } from "@/contexts/ui-preferences";
import type { UiPluginPresets } from "@/types/ui-preferences";
import { tabsApi, useShellHosts } from "@/registry/shell-bridge";
import { invokeAction } from "@/registry/action-registry";
import { useSshAuthProviders } from "@/hooks/useSshAuthProviders";
import { useActionSlot } from "@/hooks/use-action-slot";
import { usePluginComponent } from "./component-registry";
import { usePluginShell } from "@/shell/controller/plugin-shell";
import { useOptionalHostStatusEntry } from "@/lib/server-status";
import { getLiveHostStatus } from "@/lib/server-status";
import { getForeignRuntime } from "@/registry/foreign-runtime";

/**
 * Core permission groups, mirroring RESERVED_PERMISSION_PREFIXES in the SDK
 * manifest module, which is not imported here because it pulls semver into
 * the browser bundle. A plugin's own namespace is covered by knownPluginIds()
 * below.
 */
const CORE_PERMISSION_GROUPS = ["hosts", "credentials", "admin"];

/**
 * Resolves a permission the way the backend's ctx.rbac does: a short name
 * belongs to the plugin, while a full id in a core group or another plugin's
 * namespace is taken as given.
 */
export function resolvePluginPermission(
  pluginId: string,
  permission: string,
): string {
  if (permission.startsWith(`${pluginId}.`)) return permission;
  const head = permission.split(".")[0];
  if (
    permission.includes(".") &&
    (CORE_PERMISSION_GROUPS.includes(head) ||
      (head !== pluginId && knownPluginIds().includes(head)))
  ) {
    return permission;
  }
  return `${pluginId}.${permission}`;
}

const apiClients = new Map<string, ReturnType<typeof createPluginApi>>();

/** Test seam: renderWithApp's `api` option stands in for the real client. */
export function setPluginApiForTesting(
  pluginId: string,
  client: ReturnType<typeof createPluginApi> | null,
): void {
  if (client) apiClients.set(pluginId, client);
  else apiClients.delete(pluginId);
}

function getApi(pluginId: string) {
  let client = apiClients.get(pluginId);
  if (!client) {
    client = createPluginApi(pluginId);
    apiClients.set(pluginId, client);
  }
  return client;
}

let currentUser: Promise<{
  userId: string;
  username: string;
  isAdmin: boolean;
} | null> | null = null;

/** Clears the cached user identity on logout or runtime teardown. */
export function resetCurrentUserCache(): void {
  currentUser = null;
}

if (typeof window !== "undefined") {
  window.addEventListener("termix:logout", resetCurrentUserCache);
}

function loadCurrentUser() {
  if (!currentUser) {
    currentUser = getUserInfo()
      .then((info) => ({
        userId: info.userId,
        username: info.username,
        isAdmin: !!info.is_admin,
      }))
      .catch(() => {
        currentUser = null;
        return null;
      });
  }
  return currentUser;
}

interface SettingsChangeDetail {
  pluginId: string;
  scope: SettingsScope;
  hostId?: number;
}

const SETTINGS_READERS: Record<
  SettingsScope,
  (pluginId: string, hostId?: number) => Promise<Record<string, unknown>>
> = {
  admin: (pluginId) => getPluginAdminSettings(pluginId),
  user: (pluginId) => getPluginUserSettings(pluginId),
  host: (pluginId, hostId) => getPluginHostSettings(pluginId, hostId!),
};

const SETTINGS_WRITERS: Record<
  SettingsScope,
  (
    pluginId: string,
    values: Record<string, unknown>,
    hostId?: number,
  ) => Promise<Record<string, unknown>>
> = {
  admin: (pluginId, values) => updatePluginAdminSettings(pluginId, values),
  user: (pluginId, values) => updatePluginUserSettings(pluginId, values),
  host: (pluginId, values, hostId) =>
    updatePluginHostSettings(pluginId, hostId!, values),
};

/**
 * A single plugin page (the mobile web view) also shows other plugins'
 * parts, which the embedder draws over it. The runtime is set before
 * anything renders, so the source never switches.
 */
function usePageExtensions(pointId: string) {
  const useSource = getForeignRuntime()?.withOwn
    ? useOwnAndForeignExtensions
    : useExtensions;
  return useSource(pointId);
}

function useOwnAndForeignExtensions(pointId: string) {
  const own = useExtensions(pointId);
  const foreign = getForeignRuntime()!.useExtensions(pointId);
  return useMemo(() => [...own, ...foreign], [own, foreign]);
}

function usePageComponent(id: string) {
  const useSource = getForeignRuntime()?.withOwn
    ? useOwnOrForeignComponent
    : usePluginComponent;
  return useSource(id);
}

function useOwnOrForeignComponent(id: string) {
  const own = usePluginComponent(id);
  const foreign = getForeignRuntime()!.useComponent(id);
  return own ?? foreign;
}

export const pluginHostBridge: PluginHostBridge = {
  usePluginId() {
    const pluginId = usePluginScope();
    if (!pluginId) {
      throw new Error(
        "SDK hooks can only be used inside a component a plugin registered",
      );
    }
    return pluginId;
  },

  useDocsUrl(pluginId, page, anchor) {
    return usePluginDocsUrl(pluginId, page, anchor);
  },

  useTranslation(pluginId) {
    const { t, i18n } = useI18nTranslation(pluginId);
    return {
      t: t as unknown as (
        key: string,
        options?: Record<string, unknown> | string,
      ) => string,
      language: i18n.language,
    };
  },

  usePermission(pluginId, permission) {
    const { has, loaded } = usePermissions();
    return loaded && has(resolvePluginPermission(pluginId, permission));
  },

  useSettings(pluginId, scope, hostId) {
    const numericHostId =
      hostId === undefined ? undefined : Number.parseInt(String(hostId), 10);
    const key = `${pluginId}|${scope}|${numericHostId ?? ""}`;
    const [state, setState] = useState<{
      key: string;
      values: Record<string, unknown>;
      loaded: boolean;
    }>({ key, values: {}, loaded: false });

    useEffect(() => {
      let cancelled = false;
      if (scope === "host" && !Number.isFinite(numericHostId)) return;
      const read = () =>
        SETTINGS_READERS[scope](pluginId, numericHostId)
          .then((values) => {
            if (!cancelled) setState({ key, values, loaded: true });
          })
          .catch(() => {
            if (!cancelled)
              setState((prev) =>
                prev.key === key
                  ? { ...prev, loaded: true }
                  : { key, values: {}, loaded: true },
              );
          });
      void read();
      // Saved from the settings page, which keeps its own copy of the form.
      const onChanged = (event: Event) => {
        const detail = (event as CustomEvent<SettingsChangeDetail>).detail;
        if (detail?.pluginId !== pluginId || detail.scope !== scope) return;
        if (scope === "host" && detail.hostId !== numericHostId) return;
        void read();
      };
      window.addEventListener(PLUGIN_SETTINGS_CHANGED_EVENT, onChanged);
      return () => {
        cancelled = true;
        window.removeEventListener(PLUGIN_SETTINGS_CHANGED_EVENT, onChanged);
      };
    }, [pluginId, scope, numericHostId, key]);

    const save = useCallback(
      async (values: Record<string, unknown>) => {
        const saved = await SETTINGS_WRITERS[scope](
          pluginId,
          values,
          numericHostId,
        );
        setState({ key, values: saved, loaded: true });
      },
      [pluginId, scope, numericHostId, key],
    );

    // Values read for another host or scope are never shown for this one.
    const current = state.key === key;
    return useMemo<SettingsState>(
      () => ({
        values: current ? state.values : {},
        loaded: current && state.loaded,
        save,
      }),
      [current, state, save],
    );
  },

  useHost(hostId) {
    const pluginId = usePluginScope();
    const { hosts } = useShellHosts();
    return useMemo(() => {
      if (hostId === undefined || hostId === null) return null;
      const found = hosts.find((host) => host.id === String(hostId));
      return found ? toPluginHostRecord(found, pluginId) : null;
    }, [hosts, hostId, pluginId]);
  },

  useHosts() {
    const pluginId = usePluginScope();
    const { hosts, loaded } = useShellHosts();
    return useMemo(
      () => ({
        hosts: hosts.map((host) => toPluginHostRecord(host, pluginId)),
        loaded,
      }),
      [hosts, loaded, pluginId],
    );
  },

  useCurrentUser() {
    const [user, setUser] = useState<{
      userId: string;
      username: string;
      isAdmin: boolean;
    } | null>(null);
    useEffect(() => {
      let cancelled = false;
      loadCurrentUser().then((next) => {
        if (!cancelled) setUser(next);
      });
      return () => {
        cancelled = true;
      };
    }, []);
    return user;
  },

  useTheme() {
    const { mode } = useTheme();
    return { theme: mode };
  },

  useShell() {
    return usePluginShell(usePluginScope());
  },

  toast: {
    success: (message) => toast.success(message),
    error: (message) => toast.error(message),
    info: (message) => toast.info(message),
    warning: (message) => toast.warning(message),
  },

  getApi: (pluginId) => getApi(pluginId),
  getApiFor: (pluginId, origin) =>
    pluginApiFor(
      pluginId,
      origin as "local" | "remote" | undefined,
      getApi(pluginId) as never,
    ) as never,

  useTabs: () => tabsApi,

  invokeAction: (id, ...args) => invokeAction(id, ...args),

  useSshAuthTypes: () => {
    const { providers, loaded } = useSshAuthProviders();
    return {
      loaded,
      types: providers
        .filter((option) => option.available)
        .map((option) => ({
          type: option.type,
          labelKey: option.editorTitleKey ?? option.labelKey,
          pluginId: option.pluginId,
          credentialType: option.credentialType,
          supportsBackground: option.supportsBackground,
          quickConnect: option.quickConnect === true,
        })),
    };
  },

  useSlotContributions: (slotId, context) => useActionSlot(slotId, context),

  hostProtocols: (record) => [
    ...(record.enableSsh !== false ? ["ssh"] : []),
    ...enabledHostProtocols(
      record as { pluginSettings?: Record<string, Record<string, unknown>> },
    ).map((protocol) => protocol.id),
  ],

  usePluginComponent: (id) => usePageComponent(id),

  useHostStatus: (hostId) => {
    return useOptionalHostStatusEntry(hostId);
  },

  useHostActions: () => useHostActions() as unknown as HostActionContribution[],

  useCompanions: (tabType) => {
    const defs = useCompanionDefs();
    return defs
      .filter((def) => !def.tabTypes?.length || def.tabTypes.includes(tabType))
      .map((def) => ({
        id: def.id,
        titleKey: def.titleKey ?? def.id,
        icon: def.icon as never,
      }));
  },

  useActivityTypes: () => {
    const defs = useTabTypes();
    const types = new Set<string>();
    for (const def of defs) {
      for (const type of def.activityTypes ?? []) types.add(type);
    }
    return [...types];
  },

  activityTarget: (type) => {
    const def = tabTypeForActivity(type);
    if (!def) return undefined;
    return { icon: def.icon, tab: def.id, titleKey: def.titleKey };
  },

  useExtensions: (pointId) =>
    usePageExtensions(pointId) as ExtensionContribution[],
  getExtension: (pointId, id) =>
    (getExtension(pointId, id) ??
      getForeignRuntime()?.getExtension(pointId, id)) as
      ExtensionContribution | undefined,

  usePluginUiPreferences: (pluginId) => {
    const ctx = useUiPreferencesContext();
    const store = usePluginStore();
    const presets = store.records.get(pluginId)?.summary.contributes
      ?.uiPresets as UiPluginPresets | undefined;
    const values = ctx
      ? ctx.resolvePlugin(pluginId, presets)
      : { ...(presets?.balanced ?? {}) };
    return {
      values,
      set: (key, value) => ctx?.setPluginOverride(pluginId, key, value),
    };
  },

  core: {
    logActivity: async (type, hostId, hostName) => {
      await logActivity(type, hostId, hostName);
    },
    getHostPassword: async (hostId, field) =>
      (await getHostPassword(hostId, field)) ?? null,
    patchOpenTab: (instanceId, updates) => patchOpenTab(instanceId, updates),
    getCustomKeybindings: async () =>
      parseCustomKeybindings((await getUserPreferences()).customKeybindings),
    runKeybindingAction: (action, context) =>
      runKeybindingAction(action, context),
    getClientPreference: (name) => getCookie(name),
    setClientPreference: (name, value) => {
      void setCookie(name, value, 365);
    },
    listHosts: async (pluginId) =>
      (await getSSHHosts()).map((host) => {
        const status = getLiveHostStatus(host.id);
        return toPluginHostRecord(
          { ...host, status, online: status === "online" },
          pluginId ?? null,
        );
      }),
    notifyHostsChanged: () => {
      hostsChanged.notify();
    },
    getHostStatusColorScheme: () => readStatusColorScheme(),
    getLocalAuthToken: () => {
      if (!isElectron()) return null;
      return readLocal("jwt");
    },
    listCredentials: async () => {
      const raw = await getCredentials();
      const list = Array.isArray(raw)
        ? raw
        : ((raw as { credentials?: unknown[] }).credentials ?? []);
      return (list as Record<string, unknown>[]).map((c) => ({
        id: Number(c.id),
        name: String(c.name ?? ""),
        username: typeof c.username === "string" ? c.username : undefined,
        authType: typeof c.authType === "string" ? c.authType : undefined,
      }));
    },
  },
};

/** Installs the bridge. Idempotent. */
export function installPluginHostBridge(): void {
  __setPluginHost(pluginHostBridge);
}
