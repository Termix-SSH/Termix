import type { PluginManifest } from "../../plugins/manifest.js";

/**
 * Same id, settings and permission the Usage Statistics plugin had. The
 * three include switches are hidden now: one switch decides, and an earlier
 * choice to leave a part out is still honored.
 */
export const manifest: PluginManifest = {
  id: "telemetry",
  name: "Usage Statistics",
  version: "1.1.0",
  description:
    "Sends a small anonymous daily report so we can see how Termix is used.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/telemetry",
  category: "Monitoring",
  icon: "ChartNoAxesColumn",
  features: [
    "Never sends usernames, hostnames or credentials",
    "One switch to turn it off",
    "Preview the exact report before it is sent",
  ],
  env: [
    {
      name: "ENABLE_TELEMETRY",
      description:
        "true or false. Turns usage statistics on or off and locks the setting.",
    },
    {
      name: "POSTHOG_API_KEY",
      description:
        "Send reports to your own PostHog project instead of the Termix one.",
    },
    {
      name: "POSTHOG_HOST",
      description: "PostHog server to send to.",
      default: "https://us.i.posthog.com",
    },
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: [
    "db:core-refs",
    "network:outbound",
    "network:serve",
    "events:core",
    "db:own",
    "kv:own",
    "plugins:read",
    "ui:surface",
  ],
  sandbox: {
    schedules: [{ id: "check", every: 3600000 }],
    events: ["host.login", "host.session.status"],
  },
  contributes: {
    permissions: [
      {
        name: "manage",
        titleKey: "permissions.manage.title",
        descriptionKey: "permissions.manage.description",
        defaultRoles: ["admin"],
      },
    ],
    settings: {
      admin: [
        {
          key: "enabled",
          type: "boolean",
          labelKey: "settings.enabled.label",
          descriptionKey: "settings.enabled.description",
          default: true,
        },
        {
          key: "status",
          type: "custom",
          component: "status",
          labelKey: "settings.status.label",
          permission: "manage",
        },
        {
          key: "includePlatform",
          type: "boolean",
          hidden: true,
          default: true,
        },
        {
          key: "includeFeatureUsage",
          type: "boolean",
          hidden: true,
          default: true,
        },
        { key: "includePlugins", type: "boolean", hidden: true, default: true },
        { key: "instanceId", type: "string", hidden: true, default: "" },
      ],
      user: [
        {
          key: "shareFeatureUsage",
          type: "boolean",
          labelKey: "settings.shareFeatureUsage.label",
          descriptionKey: "settings.shareFeatureUsage.description",
          default: true,
        },
      ],
    },
  },
  platforms: ["linux", "win32", "darwin"],
  desktop: "server",
};
