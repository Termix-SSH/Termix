import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version and contributions the Homepage plugin had. */
export const manifest: PluginManifest = {
  id: "homepage",
  name: "Homepage",
  version: "1.2.4",
  description:
    "A drag and drop widget page for your servers and services, plus service links for the dashboard.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/homepage",
  video: "https://www.youtube.com/watch?v=__NcKvTqC3k",
  category: "Productivity",
  icon: "LayoutGrid",
  features: [
    "Drag, resize and arrange widgets on a grid",
    "Widgets for host status, pings, service links, bookmarks, search, clocks, calendars, weather, RSS, notes, images, iframes, custom APIs and a live terminal",
    "Other features add their own widgets, like Docker, Tunnels and Host Metrics",
    "Widgets and service links on the dashboard",
    "Syncs between the desktop app and a Termix server",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.7.0",
  },
  capabilities: [
    "db:own",
    "desktop:window",
    "hosts:activity-provide",
    "network:serve",
    "network:outbound",
    "ui:surface",
  ],
  provides: [
    {
      service: "homepage.items",
      version: "1.0.0",
      permission: "homepage.use",
    },
  ],
  platforms: ["linux", "win32", "darwin"],
  contributes: {
    tabs: [
      {
        id: "homepage",
        titleKey: "nav.homepage",
        icon: "LayoutGrid",
        openFrom: ["palette"],
      },
    ],
    dashboardCards: [
      {
        id: "service_links",
        titleKey: "dashboard.serviceLinks",
      },
    ],
    permissions: [
      {
        name: "use",
        titleKey: "permissions.use.title",
        descriptionKey: "permissions.use.description",
        defaultRoles: ["admin", "user"],
      },
    ],
    syncEntities: ["dashboardServiceLinks", "homepageItems", "homepageLayouts"],
    settings: {
      admin: [
        {
          key: "privateEndpoints",
          type: "textarea",
          labelKey: "settings.privateEndpoints.label",
          descriptionKey: "settings.privateEndpoints.description",
          default: "",
        },
        {
          key: "privateCertificateAuthority",
          type: "textarea",
          labelKey: "settings.privateCertificateAuthority.label",
          descriptionKey: "settings.privateCertificateAuthority.description",
          default: "",
        },
      ],
    },
    uses: ["terminal.view"],
  },
};
