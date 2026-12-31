import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version and contributions the Classic Layout plugin had. */
export const manifest: PluginManifest = {
  id: "classic-layout",
  name: "Classic Layout",
  version: "1.3.0",
  description:
    "The classic Termix layout with an icon rail, sidebar, tab bar and dock.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/classic-layout",
  video: "https://www.youtube.com/watch?v=swZyCHgWpHg",
  category: "Productivity",
  icon: "PanelLeft",
  features: [
    "Icon rail, resizable sidebar, tab bar and right dock",
    "Dashboard, Manage and Settings screens",
    "Host and credential lists with the host editor",
    "Command palette and mobile bottom bar",
  ],
  env: [],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.6.0",
  },
  capabilities: [
    "files:own",
    "network:serve",
    "settings:read-core",
    "ui:surface",
  ],
  sandbox: {
    registry: ["classic-layout.brandingProvider"],
  },
  contributes: {
    permissions: [
      {
        name: "branding",
        titleKey: "permissions.branding.title",
        descriptionKey: "permissions.branding.description",
        defaultRoles: ["admin"],
      },
      {
        name: "interface-defaults",
        titleKey: "permissions.interfaceDefaults.title",
        descriptionKey: "permissions.interfaceDefaults.description",
        defaultRoles: ["admin"],
      },
    ],
    uiPresets: {
      simple: {
        railAppsMenu: true,
        railPins: [],
        railPinsSet: false,
      },
      balanced: {
        railAppsMenu: true,
        railPins: [],
        railPinsSet: false,
      },
      advanced: {
        railAppsMenu: false,
        railPins: [],
        railPinsSet: false,
      },
    },
    tabs: [
      {
        id: "hosts",
        titleKey: "frame.allHosts",
        icon: "Server",
        openFrom: ["rail"],
      },
      {
        id: "host-overview",
        titleKey: "frame.overview",
        icon: "Server",
        openFrom: ["host-context-menu"],
      },
      {
        id: "credentials",
        titleKey: "nav.credentials",
        icon: "KeyRound",
        openFrom: ["rail"],
      },
      {
        id: "connections",
        titleKey: "nav.connections",
        icon: "Plug",
        openFrom: ["rail"],
      },
      {
        id: "quick-connect",
        titleKey: "nav.quickConnect",
        icon: "Zap",
        openFrom: ["rail"],
      },
      {
        id: "dashboard",
        titleKey: "tab.dashboard",
        icon: "LayoutDashboard",
        openFrom: ["rail"],
      },
      {
        id: "host-edit",
        titleKey: "hostEditor.tabTitle",
        icon: "Pencil",
        openFrom: ["host-context-menu"],
      },
      {
        id: "add-host",
        titleKey: "hostEditor.addTitle",
        icon: "Plus",
        openFrom: ["rail"],
      },
      {
        id: "host-defaults",
        titleKey: "hostEditor.defaultsTitle",
        icon: "SlidersHorizontal",
        openFrom: ["rail"],
      },
      {
        id: "host-manager",
        titleKey: "tab.manage",
        icon: "LibraryBig",
        openFrom: ["rail"],
      },
      {
        id: "settings",
        titleKey: "tab.settings",
        icon: "Settings",
        openFrom: ["rail"],
      },
    ],
    settings: {
      user: [
        {
          key: "hostRows",
          type: "json",
          labelKey: "settings.user.hostRows.label",
          default: {},
          hidden: true,
        },
      ],
    },
  },
  platforms: ["linux", "win32", "darwin"],
};
