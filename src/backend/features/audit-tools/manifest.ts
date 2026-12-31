import type { PluginManifest } from "../../plugins/manifest.js";

/** Same id, setting keys, permission and URLs the Audit Tools plugin had. */
export const manifest: PluginManifest = {
  id: "audit-tools",
  name: "Audit Tools",
  version: "1.2.1",
  description:
    "Send the audit log to your SIEM and export it as CSV or NDJSON.",
  author: {
    name: "Termix",
  },
  license: "Apache-2.0",
  docs: "https://docs.termix.site/plugins/audit-tools",
  video: "https://www.youtube.com/watch?v=RXxwhjN3HcI",
  category: "Access & Security",
  icon: "ClipboardList",
  features: [
    "Forward every audit entry to an HTTP collector as it happens",
    "Catch up on entries written while the collector or Termix was down",
    "Export the audit log as CSV or NDJSON with the filters of the viewer",
    "Check the audit log's hash chain and download its newest hash",
  ],
  engine: {
    termix: ">=26.11.2-0",
    api: "^2.0.0",
  },
  capabilities: [
    "audit:read",
    "network:outbound",
    "network:serve",
    "kv:own",
    "ui:surface",
    "notify:send",
  ],
  contributes: {
    permissions: [
      {
        name: "export",
        titleKey: "permissions.export.title",
        descriptionKey: "permissions.export.description",
        defaultRoles: ["admin"],
      },
    ],
    settings: {
      // Hidden: the audit log screen draws them as one form with its own Save.
      admin: [
        {
          key: "url",
          type: "string",
          labelKey: "settings.admin.url.label",
          descriptionKey: "settings.admin.url.description",
          default: "",
          hidden: true,
        },
        {
          key: "token",
          type: "secret",
          labelKey: "settings.admin.token.label",
          descriptionKey: "settings.admin.token.description",
          hidden: true,
        },
        {
          key: "alertOnFailure",
          type: "boolean",
          labelKey: "settings.admin.alertOnFailure.label",
          descriptionKey: "settings.admin.alertOnFailure.description",
          default: true,
          hidden: true,
        },
        {
          key: "allowPrivate",
          type: "boolean",
          labelKey: "settings.admin.allowPrivate.label",
          descriptionKey: "settings.admin.allowPrivate.description",
          default: false,
          hidden: true,
        },
      ],
    },
  },
  platforms: ["linux", "win32", "darwin"],
};
