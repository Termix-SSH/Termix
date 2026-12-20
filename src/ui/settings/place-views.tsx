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
        <PlaceFields place={place} />
      </PlaceBody>
    );
  };
}

export const PLACE_VIEWS: Record<string, React.ComponentType> = {
  account: React.lazy(() => import("./you/AccountPlace")),
  look: React.lazy(() => import("./you/LookPlace")),
  layout: React.lazy(() => import("./you/LayoutPlace")),
  hosts: React.lazy(() => import("./you/HostListPlace")),
  terminal: React.lazy(() => import("./you/TerminalPlace")),
  files: fieldsPlace("files"),
  stats: fieldsPlace("stats"),
  shortcuts: React.lazy(() => import("./you/ShortcutsPlace")),
  alerts: fieldsPlace("alerts"),
  sync: React.lazy(() => import("./you/SyncPlace")),
  device: React.lazy(() => import("./you/DevicePlace")),
  users: React.lazy(() => import("./server/UsersPlace")),
  login: React.lazy(() => import("./server/LoginPlace")),
  email: React.lazy(() => import("./server/EmailPlace")),
  security: React.lazy(() => import("./server/SecurityPlace")),
  connections: React.lazy(() => import("./server/ConnectionsPlace")),
  updates: React.lazy(() => import("./server/UpdatesPlace")),
  plugins: React.lazy(() => import("./server/PluginsPlace")),
  data: React.lazy(() => import("./server/DataPlace")),
  usage: fieldsPlace("usage"),
  about: React.lazy(() => import("./server/AboutPlace")),
};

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
