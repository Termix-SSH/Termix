import * as React from "react";
import { PlaceFields } from "./PlaceFields";
import { PlaceBody } from "./parts";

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
  let pending: ReturnType<typeof load> | undefined;
  function warm() {
    pending ??= load().catch((error) => {
      pending = undefined;
      throw error;
    });
    return pending;
  }
  function View() {
    const Component = React.use(warm()).default;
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
