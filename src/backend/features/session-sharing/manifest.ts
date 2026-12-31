import type { PluginManifest } from "../../plugins/manifest.js";

/**
 * Same id, tables, setting keys, URLs and guest link address the Session
 * Sharing plugin had. Its meeting rooms, dashboard card and operations are
 * gone.
 */
export const manifest: PluginManifest = {
  id: "session-sharing",
  name: "Session Sharing",
  version: "1.2.3",
  description:
    "Share a live terminal or remote desktop session by link or with a Termix user.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/session-sharing",
  video: "https://www.youtube.com/watch?v=fGxbNmGGeRY",
  category: "Productivity",
  icon: "Share2",
  features: [
    "Share terminal, RDP, VNC, Apple Remote Desktop, Telnet and RustDesk sessions",
    "Share by link with anyone, or with a Termix user",
    "View only, or let them control the session",
    "Links expire, can have a password and can be ended at once",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.7.0",
  },
  capabilities: [
    "hosts:read",
    "db:own",
    "db:core-refs",
    "network:serve",
    "ui:surface",
  ],
  contributes: {
    guest: true,
    guestViews: ["shared"],
    tabs: [
      {
        id: "shared",
        titleKey: "guest.title",
        icon: "Users",
        openFrom: [],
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
          key: "globallyEnabled",
          type: "boolean",
          labelKey: "settings.admin.globallyEnabled.label",
          descriptionKey: "settings.admin.globallyEnabled.description",
          default: true,
        },
        {
          key: "publicUrl",
          type: "string",
          labelKey: "settings.admin.publicUrl.label",
          descriptionKey: "settings.admin.publicUrl.description",
          placeholderKey: "settings.admin.publicUrl.placeholder",
          default: "",
        },
      ],
      host: {
        // Every session type can be shared, not only SSH.
        editorGroup: "top",
        editorOrder: 86,
        fields: [
          {
            key: "allowSessionSharing",
            type: "boolean",
            labelKey: "settings.host.allowSessionSharing.label",
            descriptionKey: "settings.host.allowSessionSharing.description",
            default: true,
          },
        ],
      },
    },
  },
  platforms: ["linux", "win32", "darwin"],
};
