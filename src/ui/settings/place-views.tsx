/* eslint-disable react-refresh/only-export-components */
import * as React from "react";
import { useTranslation } from "react-i18next";
import type { PluginSummary } from "@/api/plugins-api";
import { FeatureFields } from "./FeatureFields";
import { PlaceFields } from "./PlaceFields";
import { Muted, PlaceBody } from "./parts";
import { useSettings } from "./context";

/** A place that only shows built-in feature settings. */
function fieldsPlace(place: string): React.ComponentType {
  return function FieldsPlace() {
    return (
      <PlaceBody>
        <PlaceFields place={place} standalone />
      </PlaceBody>
    );
  };
}

function lazyPlace(load: () => Promise<{ default: React.ComponentType }>) {
  let loaded: React.ComponentType | undefined;
  let pending: ReturnType<typeof load> | undefined;
  function warm() {
    pending ??= load()
      .then((module) => {
        loaded = module.default;
        return module;
      })
      .catch((error) => {
        pending = undefined;
        throw error;
      });
    return pending;
  }
  function View() {
    const Component = loaded ?? React.use(warm()).default;
    return <Component />;
  }
  return { View, warm };
}

const modules: Record<string, ReturnType<typeof lazyPlace>> = {
  account: lazyPlace(() => import("./you/AccountPlace")),
  look: lazyPlace(() => import("./you/LookPlace")),
  layout: lazyPlace(() => import("./you/LayoutPlace")),
  hosts: lazyPlace(() => import("./you/HostListPlace")),
  terminal: lazyPlace(() => import("./you/TerminalPlace")),
  shortcuts: lazyPlace(() => import("./you/ShortcutsPlace")),
  sync: lazyPlace(() => import("./you/SyncPlace")),
  device: lazyPlace(() => import("./you/DevicePlace")),
  users: lazyPlace(() => import("./server/UsersPlace")),
  login: lazyPlace(() => import("./server/LoginPlace")),
  email: lazyPlace(() => import("./server/EmailPlace")),
  security: lazyPlace(() => import("./server/SecurityPlace")),
  connections: lazyPlace(() => import("./server/ConnectionsPlace")),
  updates: lazyPlace(() => import("./server/UpdatesPlace")),
  plugins: lazyPlace(() => import("./server/PluginsPlace")),
  data: lazyPlace(() => import("./server/DataPlace")),
  about: lazyPlace(() => import("./server/AboutPlace")),
};

const fieldViews: Record<string, React.ComponentType> = {
  files: fieldsPlace("files"),
  stats: fieldsPlace("stats"),
  alerts: fieldsPlace("alerts"),
  usage: fieldsPlace("usage"),
};

export function warmPlace(id: string) {
  return modules[id]?.warm();
}

export function viewFor(id: string) {
  return modules[id]?.View ?? fieldViews[id];
}

/** One installed plugin's own settings, as its own page. */
export function PluginPlace({ plugin }: { plugin: PluginSummary }) {
  const { t } = useTranslation();
  const { isAdmin } = useSettings();
  const settings = plugin.contributes?.settings;
  const user = settings?.user?.length ? settings.user : null;
  const admin = isAdmin && settings?.admin?.length ? settings.admin : null;
  return (
    <PlaceBody>
      {user && (
        <FeatureFields
          plugin={plugin}
          scope="user"
          title={admin ? t("settings.plugin.forYou") : undefined}
        />
      )}
      {admin && (
        <FeatureFields
          plugin={plugin}
          scope="admin"
          title={t("settings.plugin.forEveryone")}
        />
      )}
      {!user && !admin && <Muted>{t("settings.nothingHere")}</Muted>}
    </PlaceBody>
  );
}
