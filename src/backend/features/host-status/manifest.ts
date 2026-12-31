import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version and contributions the Host Status plugin had. */
export const manifest: PluginManifest = {
  id: "host-status",
  name: "Host Status",
  version: "1.2.1",
  description:
    "Shows if each host is online with a dot in the host list, checked by connecting to its port.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/host-status",
  video: "https://www.youtube.com/watch?v=QScHdY85Tcc",
  category: "Monitoring",
  icon: "Activity",
  features: [
    "An online or offline dot for every host",
    "Checks the host's port and never logs in",
    "Checks through jump hosts",
    "An open session or a working login counts as online",
    "Set the check interval for everyone or for one host",
    "A history of outages and the percent each host was online",
  ],
  env: [],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.4.0",
  },
  capabilities: [
    "hosts:read",
    "hosts:status-provide",
    "network:probe",
    "network:serve",
    "ssh:connect",
    "db:own",
    "kv:own",
    "events:core",
    "users:impersonate",
    "notify:send",
    "operations:provide",
  ],
  sandbox: {
    events: ["host.session.status", "host.updated", "host.deleted"],
  },
  platforms: ["linux", "win32", "darwin"],
  contributes: {
    settings: {
      admin: [
        {
          key: "intervalSeconds",
          type: "number",
          labelKey: "settings.admin.intervalSeconds.label",
          descriptionKey: "settings.admin.intervalSeconds.description",
          min: 5,
          max: 3600,
          default: 30,
        },
        {
          key: "alertOnOffline",
          type: "boolean",
          labelKey: "settings.admin.alertOnOffline.label",
          descriptionKey: "settings.admin.alertOnOffline.description",
          default: true,
        },
        {
          key: "warnCertificates",
          type: "boolean",
          labelKey: "settings.admin.warnCertificates.label",
          descriptionKey: "settings.admin.warnCertificates.description",
          default: true,
        },
        {
          key: "historyDays",
          type: "number",
          labelKey: "settings.admin.historyDays.label",
          descriptionKey: "settings.admin.historyDays.description",
          min: 1,
          max: 365,
          default: 90,
        },
      ],
    },
    permissions: [
      {
        name: "view",
        titleKey: "permissions.view.title",
        descriptionKey: "permissions.view.description",
        defaultRoles: ["admin", "user"],
      },
    ],
    operations: {
      actions: [
        {
          id: "host-status.check",
          titleKey: "operations.check.title",
          icon: "Activity",
          scope: "host",
          risk: "read",
          permission: "view",
          hostAccess: "connect",
          surfaces: {
            assistant: true,
            mcp: true,
          },
        },
      ],
      signals: [
        {
          id: "host-status.online",
          titleKey: "operations.online.title",
          read: "host-status.check",
          scope: "host",
          kind: "status",
          refreshSec: 60,
        },
      ],
    },
  },
};
