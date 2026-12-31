import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version and contributions the Sync plugin had. */
export const manifest: PluginManifest = {
  id: "sync",
  name: "Sync",
  version: "1.3.2",
  description:
    "Sync the desktop app with one or more servers, and manage other Termix servers as remote sites from a master.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/sync",
  video: "https://www.youtube.com/watch?v=3CjG7dgAD9Y",
  category: "Infrastructure",
  icon: "RefreshCw",
  features: [
    "Link the desktop app to a server and keep hosts, credentials and settings in sync, with an offline copy",
    "Link several servers and accounts and switch between them, each with its own copy",
    "Add other Termix servers as remote sites with an API key",
    "The hosts of other Termix servers appear as real hosts in your own list, read only and kept up to date",
    "Open a session on one of them like on any host, with the remote server doing the connecting",
    "A documented sync protocol that other clients can use",
  ],
  env: [],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.6.0",
  },
  capabilities: [
    "sync:provide",
    "db:own",
    "hosts:read",
    "hosts:write",
    "hosts:lock",
    "ssh:transport",
    "users:impersonate",
    "network:outbound",
    "network:serve",
    "kv:own",
    "secrets:own",
    "ui:surface",
    "operations:provide",
    "notify:send",
    "network:sockets",
  ],
  sandbox: {
    schedules: [
      {
        id: "sites",
        every: 60000,
      },
      {
        id: "origin-links",
        every: 30000,
      },
    ],
  },
  contributes: {
    permissions: [
      {
        name: "sites",
        titleKey: "permissions.sites.title",
        descriptionKey: "permissions.sites.description",
        defaultRoles: ["admin"],
      },
    ],
    settings: {
      host: {
        fields: [
          {
            key: "siteId",
            type: "number",
            labelKey: "settings.host.site",
            hidden: true,
            defaultable: false,
          },
          {
            key: "remoteId",
            type: "number",
            labelKey: "settings.host.site",
            hidden: true,
            defaultable: false,
          },
          {
            key: "remoteStatus",
            type: "string",
            labelKey: "settings.host.site",
            hidden: true,
            defaultable: false,
          },
        ],
      },
      admin: [
        {
          key: "sites",
          type: "custom",
          component: "sites",
          labelKey: "settings.admin.sites.label",
        },
        {
          key: "deviceSync",
          type: "boolean",
          labelKey: "settings.admin.deviceSync.label",
          descriptionKey: "settings.admin.deviceSync.description",
          default: true,
        },
        {
          key: "alertOnSiteErrors",
          type: "boolean",
          labelKey: "settings.admin.alertOnSiteErrors.label",
          descriptionKey: "settings.admin.alertOnSiteErrors.description",
          default: true,
        },
      ],
    },
    panels: [
      {
        id: "sync",
        titleKey: "sync.navTitle",
        icon: "Cloud",
      },
    ],
    operations: {
      actions: [
        {
          id: "sync.list-sites",
          titleKey: "operations.list.title",
          icon: "Network",
          scope: "server",
          risk: "read",
          permission: "sites",
          surfaces: {
            assistant: true,
            mcp: true,
            palette: false,
          },
        },
        {
          id: "sync.refresh-site",
          titleKey: "operations.refresh.title",
          icon: "RefreshCw",
          scope: "server",
          risk: "change",
          permission: "sites",
          dryRun: "describe",
          idempotent: true,
          exclusive: true,
          inputs: [
            {
              key: "site",
              type: "string",
              labelKey: "operations.site",
              required: true,
              optionsFrom: "sync.list-sites",
            },
          ],
          surfaces: {
            assistant: true,
            mcp: true,
          },
        },
      ],
      signals: [
        {
          id: "sync.sites",
          titleKey: "operations.sites.title",
          read: "sync.list-sites",
          scope: "server",
          kind: "status",
          refreshSec: 300,
        },
      ],
    },
    dashboardCards: [
      {
        id: "sync-sites",
        titleKey: "card.title",
        icon: "Cloud",
      },
    ],
  },
  platforms: ["linux", "win32", "darwin"],
  desktop: "local",
};
