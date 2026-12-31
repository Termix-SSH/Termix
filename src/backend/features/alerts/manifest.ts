import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, version and contributions the Alerts plugin had. */
export const manifest: PluginManifest = {
  id: "alerts",
  name: "Alerts",
  version: "1.4.1",
  description:
    "One inbox for every alert in Termix, with delivery to the mobile app, webhooks, ntfy, Discord and email.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/alerts",
  video: "https://www.youtube.com/watch?v=KW3-SZ7Th_8",
  category: "Monitoring",
  icon: "Bell",
  features: [
    "One inbox for alerts from every part of Termix",
    "Popups for new alerts",
    "Send alerts to Discord, Slack, Teams, Telegram, ntfy, Gotify, Pushover, Matrix, email or a webhook",
    "Push notifications on your phone through the Termix app",
    "Rules that pick which alerts go where",
    "Optional news from the Termix team, like security notices and releases",
    "An alerts inbox card for the dashboard",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: [
    "db:core-refs",
    "db:own",
    "events:core",
    "network:outbound",
    "network:serve",
    "notify:hub",
    "secrets:own",
    "settings:read-core",
    "ui:surface",
    "operations:provide",
    "notify:send",
    "network:sockets",
    "kv:own",
    "hosts:read",
  ],
  sandbox: {
    schedules: [
      {
        id: "prune",
        every: 21600000,
      },
      {
        id: "announcements",
        every: 1800000,
      },
      {
        id: "delivery",
        every: 60000,
      },
    ],
    events: [
      "user.data_wiped",
      "host.key.changed",
      "host.key.updated",
      "plugin.alerts.problem_resolved",
    ],
  },
  contributes: {
    tabs: [
      {
        id: "alerts",
        titleKey: "nav.alerts",
        icon: "Bell",
        openFrom: ["rail", "palette"],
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
    settings: {
      admin: [
        {
          key: "announcements",
          type: "boolean",
          group: "settings.group.general",
          labelKey: "settings.admin.announcements.label",
          descriptionKey: "settings.admin.announcements.description",
          default: true,
        },
        {
          key: "retentionDays",
          type: "number",
          group: "settings.group.general",
          labelKey: "settings.admin.retentionDays.label",
          descriptionKey: "settings.admin.retentionDays.description",
          default: 90,
          min: 1,
          max: 3650,
        },
        {
          key: "publicUrl",
          type: "string",
          group: "settings.group.general",
          labelKey: "settings.admin.publicUrl.label",
          descriptionKey: "settings.admin.publicUrl.description",
          placeholderKey: "settings.admin.publicUrl.placeholder",
          default: "",
        },
        {
          key: "smtpHost",
          type: "string",
          group: "settings.group.email",
          labelKey: "settings.admin.smtpHost.label",
          descriptionKey: "settings.admin.smtpHost.description",
          placeholderKey: "settings.admin.smtpHost.placeholder",
          default: "",
        },
        {
          key: "smtpPort",
          type: "number",
          group: "settings.group.email",
          labelKey: "settings.admin.smtpPort.label",
          descriptionKey: "settings.admin.smtpPort.description",
          default: 587,
          min: 1,
          max: 65535,
        },
        {
          key: "smtpSecure",
          type: "boolean",
          group: "settings.group.email",
          labelKey: "settings.admin.smtpSecure.label",
          descriptionKey: "settings.admin.smtpSecure.description",
          default: false,
        },
        {
          key: "smtpUser",
          type: "string",
          group: "settings.group.email",
          labelKey: "settings.admin.smtpUser.label",
          descriptionKey: "settings.admin.smtpUser.description",
          default: "",
        },
        {
          key: "smtpPassword",
          type: "secret",
          group: "settings.group.email",
          labelKey: "settings.admin.smtpPassword.label",
          descriptionKey: "settings.admin.smtpPassword.description",
        },
        {
          key: "smtpFrom",
          type: "string",
          group: "settings.group.email",
          labelKey: "settings.admin.smtpFrom.label",
          descriptionKey: "settings.admin.smtpFrom.description",
          placeholderKey: "settings.admin.smtpFrom.placeholder",
          default: "",
        },
      ],
      user: [
        {
          key: "popups",
          type: "select",
          labelKey: "settings.user.popups.label",
          descriptionKey: "settings.user.popups.description",
          default: "warning",
          options: [
            {
              value: "all",
              labelKey: "settings.user.popups.all",
            },
            {
              value: "warning",
              labelKey: "settings.user.popups.warning",
            },
            {
              value: "critical",
              labelKey: "settings.user.popups.critical",
            },
            {
              value: "off",
              labelKey: "settings.user.popups.off",
            },
          ],
        },
        {
          key: "alwaysShowActions",
          type: "boolean",
          labelKey: "settings.user.alwaysShowActions.label",
          descriptionKey: "settings.user.alwaysShowActions.description",
          default: false,
          // Row buttons are always shown now; kept so old values survive.
          hidden: true,
        },
      ],
    },
    uses: ["homepage.widgets"],
    dashboardCards: [
      {
        id: "alerts-inbox",
        titleKey: "card.title",
        icon: "Bell",
      },
    ],
    operations: {
      actions: [
        {
          id: "alerts.unread",
          titleKey: "operations.unread.title",
          icon: "Bell",
          scope: "server",
          risk: "read",
          permission: "use",
          surfaces: {
            palette: false,
          },
        },
        {
          id: "alerts.send",
          titleKey: "operations.send.title",
          icon: "BellRing",
          scope: "server",
          risk: "change",
          permission: "use",
          dryRun: "describe",
          inputs: [
            {
              key: "title",
              type: "string",
              labelKey: "operations.send.alertTitle",
              required: true,
            },
            {
              key: "body",
              type: "string",
              labelKey: "operations.send.body",
            },
            {
              key: "severity",
              type: "select",
              labelKey: "operations.send.severity",
              default: "info",
              options: [
                {
                  value: "info",
                  labelKey: "operations.send.info",
                },
                {
                  value: "success",
                  labelKey: "operations.send.success",
                },
                {
                  value: "warning",
                  labelKey: "operations.send.warning",
                },
                {
                  value: "critical",
                  labelKey: "operations.send.critical",
                },
              ],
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
          id: "alerts.unread-count",
          titleKey: "operations.unread.title",
          read: "alerts.unread",
          scope: "server",
          kind: "count",
          refreshSec: 120,
        },
      ],
    },
  },
  platforms: ["linux", "win32", "darwin"],
};
