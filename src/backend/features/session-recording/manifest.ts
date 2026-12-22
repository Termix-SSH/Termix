import type { PluginManifest } from "../../plugins/manifest.js";

/**
 * Same id, tables, setting keys and URLs the Session Recording plugin had.
 * Its command rules, live watching, dashboard card and operations are gone.
 */
export const manifest: PluginManifest = {
  id: "session-recording",
  name: "Session Recording",
  version: "1.2.1",
  description:
    "Record terminal and remote desktop sessions and play them back later.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/session-recording",
  video: "https://www.youtube.com/watch?v=R2PFOM8eiQo",
  category: "Terminal",
  icon: "Video",
  features: [
    "Record terminal, serial and remote desktop sessions",
    "Turn it on per host, for every host, or by hand during a session",
    "Make recording required",
    "Recordings are encrypted on disk and checked for changes",
    "Old recordings are removed by age and by total size",
    "Play, search and export recordings as text, asciicast or video",
    "Auditors see every recording and who opened it",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.7.0",
  },
  capabilities: [
    "hosts:read",
    "db:own",
    "db:core-refs",
    "files:own",
    "network:serve",
    "ui:surface",
    "events:core",
    "secrets:own",
    "notify:send",
    "kv:own",
  ],
  sandbox: {
    events: ["user.deleted"],
  },
  contributes: {
    tabs: [
      {
        id: "session-logs",
        titleKey: "list.title",
        icon: "Video",
        openFrom: ["rail", "host-context-menu"],
      },
    ],
    permissions: [
      {
        name: "view",
        titleKey: "permissions.view.title",
        descriptionKey: "permissions.view.description",
        defaultRoles: ["admin", "user"],
      },
      {
        name: "audit",
        titleKey: "permissions.audit.title",
        descriptionKey: "permissions.audit.description",
        defaultRoles: ["admin"],
      },
    ],
    settings: {
      admin: [
        {
          key: "recordAllHosts",
          type: "boolean",
          labelKey: "settings.admin.recordAllHosts.label",
          descriptionKey: "settings.admin.recordAllHosts.description",
          default: false,
        },
        {
          key: "forceRecording",
          type: "select",
          labelKey: "settings.admin.forceRecording.label",
          descriptionKey: "settings.admin.forceRecording.description",
          default: "off",
          options: [
            { value: "off", labelKey: "settings.admin.forceRecording.off" },
            {
              value: "privileged",
              labelKey: "settings.admin.forceRecording.privileged",
            },
            { value: "all", labelKey: "settings.admin.forceRecording.all" },
          ],
        },
        {
          key: "recordTypedKeys",
          type: "boolean",
          labelKey: "settings.admin.recordTypedKeys.label",
          descriptionKey: "settings.admin.recordTypedKeys.description",
          default: false,
        },
        {
          key: "retentionDays",
          type: "number",
          labelKey: "settings.admin.retentionDays.label",
          descriptionKey: "settings.admin.retentionDays.description",
          min: 1,
          max: 3650,
          default: 30,
        },
        {
          // 0 is no limit, so an upgrade never deletes anything by size.
          key: "maxTotalSizeMb",
          type: "number",
          labelKey: "settings.admin.maxTotalSizeMb.label",
          descriptionKey: "settings.admin.maxTotalSizeMb.description",
          min: 0,
          max: 100_000_000,
          default: 0,
        },
        {
          key: "folder",
          type: "string",
          labelKey: "settings.admin.folder.label",
          descriptionKey: "settings.admin.folder.description",
          default: "",
        },
        {
          key: "encryptRecordings",
          type: "boolean",
          labelKey: "settings.admin.encryptRecordings.label",
          descriptionKey: "settings.admin.encryptRecordings.description",
          default: true,
        },
        {
          key: "alertOnAccess",
          type: "select",
          labelKey: "settings.admin.alertOnAccess.label",
          descriptionKey: "settings.admin.alertOnAccess.description",
          default: "off",
          options: [
            { value: "off", labelKey: "settings.admin.alertOnAccess.off" },
            {
              value: "others",
              labelKey: "settings.admin.alertOnAccess.others",
            },
            { value: "all", labelKey: "settings.admin.alertOnAccess.all" },
          ],
        },
      ],
      host: {
        // Every session type can be recorded, not only SSH.
        editorGroup: "top",
        editorOrder: 85,
        enableKey: "enableSessionRecording",
        enableLabelKey: "settings.host.enable.label",
        enableDescriptionKey: "settings.host.enable.description",
        fields: [
          {
            key: "recordTypedKeys",
            type: "boolean",
            labelKey: "settings.host.recordTypedKeys.label",
            descriptionKey: "settings.host.recordTypedKeys.description",
            default: false,
          },
          {
            key: "includeOutputTimestamps",
            type: "boolean",
            labelKey: "settings.host.includeOutputTimestamps.label",
            descriptionKey: "settings.host.includeOutputTimestamps.description",
            default: false,
            // The export menu offers text with and without times.
            hidden: true,
          },
        ],
      },
      user: [
        {
          key: "alwaysShowActions",
          type: "boolean",
          labelKey: "settings.alwaysShowActions.label",
          descriptionKey: "settings.alwaysShowActions.description",
          default: false,
          hidden: true,
        },
      ],
    },
  },
  platforms: ["linux", "win32", "darwin"],
};
